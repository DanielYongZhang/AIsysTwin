// Independent reader for ordinary v448 zlib streams. Layout references:
// https://ioextend.github.io/NwcIO/format-notes.html §§1, 2.4–2.7.
#pragma once
#include <algorithm>
#include <array>
#include <cmath>
#include <cstring>
#include <fstream>
#include <iostream>
#include <map>
#include <stdexcept>
#include <vector>
#include <zlib.h>
namespace nwd {
using namespace std;
using Bytes=vector<unsigned char>;
inline void check(bool ok, const char *why) { if (!ok) throw runtime_error(why); }
struct Cursor {
    const Bytes &b;
    size_t p=0;
    size_t take(size_t n) {
        check(n<=b.size()-p,"truncated data");
        p+=n;
        return p-n;
    }
    template<class T> T get() {
        T v; memcpy(&v,b.data()+take(sizeof(T)),sizeof(T)); return v;
    }
    int i(){return get<int32_t>();}
    int count(int max) {int v=i(); check(v>=0 && v<=max,"invalid count");return v;}
    void align(int n){take((n-p%n)%n);}
    uint64_t wide(){align(8);return get<uint64_t>();}
    void expect(int n){check(i()==n,"unexpected field");}
    void skipText(){int n=i();check(n>=-1,"bad text");if(n>0)take(n);align(4);}
    double d(){align(8);auto v=get<double>();check(isfinite(v),"bad coordinate");return v;}
    float f(){float v=get<float>();check(isfinite(v),"bad float");return v;}
    string str(){
        int n=count(4096);
        string s((const char*)b.data()+take(n),n);
        align(4);return s;
    }
};
struct Segment {uint64_t start,len; int prefix,tail;};
struct File {
    ifstream in;
    uint64_t size;
    map<string,Segment> index;
    Bytes read(uint64_t pos, size_t len) {
        check(pos<=size && len<=size-pos && len<=512*1024*1024,"segment outside file");
        Bytes b(len);
        check(bool(in.seekg(pos).read((char*)b.data(),len)),"read failed");return b;
    }
    Bytes unpack(uint64_t pos, size_t len, size_t max) {
        auto src=read(pos,len);
        Bytes dst(min(max,maxOfChunk));
        z_stream z{};
        z.next_in=src.data(); z.avail_in=(uInt)len;
        check(inflateInit(&z)==Z_OK,"zlib unavailable");
        struct Cleanup { z_stream *s; ~Cleanup(){inflateEnd(s);} } guard{&z};
        for(;;){
            z.next_out=dst.data()+z.total_out; z.avail_out=uInt(dst.size()-z.total_out);
            int status=inflate(&z,Z_NO_FLUSH);
            if(status==Z_STREAM_END) break;
            check(status==Z_OK && z.avail_out==0 && dst.size()<max,"invalid or excessive stream");
            dst.resize(min(max,dst.size()*2));
        }
        check(z.avail_in==0,"extra bytes in stream");
        dst.resize(z.total_out);return dst;
    }
    static constexpr size_t maxOfChunk=65536;
    File(const char *path):in(path,ios::binary|ios::ate) {
        check(bool(in),"cannot read file");
        size=in.tellg();
        string h="#LcUStream-V1.1 binary double release C lichunk-008\n";
        auto start=read(0,h.size()),end=read(size-h.size()-8,h.size()+8);
        check(equal(h.begin(),h.end(),start.begin()) && equal(h.begin(),h.end(),end.begin()+8),"unsupported NWD container");
        auto off=Cursor{end}.wide();
        string fmt="#LcUStream-V1.1 binary double release utf8 navisworks:448 lizlib\n";
        auto header=read(off,fmt.size());
        check(equal(fmt.begin(),fmt.end(),header.begin()),"only Navisworks 448 lizlib supported");
        uint64_t pos=off+fmt.size()+7;
        auto dir=unpack(pos,size-h.size()-16-pos,4<<20);
        Cursor r{dir};r.expect(-1);
        auto n=r.count(4096);
        uint64_t prev=h.size();
        while(n--){
            auto name=r.str();
            name=name.substr(name.find_last_of('\\')+1);
            int flags=r.i();
            Segment s{r.wide(),r.wide(),r.i(),r.i()};
            check((flags==1||flags==3) && s.start==prev && s.start<=off && s.len<=off-s.start,"bad directory");
            prev+=s.len;
            check(index.emplace(name,s).second,"duplicate segment");
        }
        check(prev==off && r.p==dir.size(),"directory length mismatch");
    }
};
struct Vec {
    double x,y,z;
    Vec operator+(Vec v)const{return {x+v.x,y+v.y,z+v.z};}
    Vec operator-(Vec v)const{return {x-v.x,y-v.y,z-v.z};}
    Vec operator*(double s)const{return {x*s,y*s,z*s};}
    double dot(Vec v)const{return x*v.x+y*v.y+z*v.z;}
};
inline Vec xyz(Cursor &r){return {r.f(),r.f(),r.f()};}
inline Vec translation(Cursor &r){return {r.d(),r.d(),r.d()};}
struct Pose {
    Vec x{1,0,0},y{0,1,0},z{0,0,1},t{};
    Vec apply(Vec v)const{return x*v.x+y*v.y+z*v.z+t;}
    void parse(Cursor &r,int cls){
        if(cls==17){
            x=xyz(r);r.f();y=xyz(r);r.f();z=xyz(r);r.f();r.f();
            t=translation(r);return;
        }
        check(cls>=14&&cls<=16,"unsupported pose");
        t=translation(r);
        if(cls==14)return;
        double a=r.d(),b=r.d(),c=r.d(),w=r.d(),s=cls==16?r.d():1;
        double norm=a*a+b*b+c*c+w*w;
        check(norm>1e-10,"invalid rotation");
        double k=2/norm;
        x=Vec{1-k*(b*b+c*c),k*(a*b+w*c),k*(a*c-w*b)}*s;
        y=Vec{k*(a*b-w*c),1-k*(a*a+c*c),k*(b*c+w*a)}*s;
        z=Vec{k*(a*c+w*b),k*(b*c-w*a),1-k*(a*a+b*b)}*s;
    }
};
struct Ref {Vec lo,hi,center;int rec;};
struct Frag {int seq,primitives,pose,geo,color;};
struct Fragments {
    vector<Pose> poses{{}};
    vector<Ref> refs;
    vector<Frag> rows;
    struct Object {int cls,value;};
    vector<Object> ids=vector<Object>(100);
    int pointer(Cursor &r,int expected){
        auto id=r.i();
        if(id==0) return expected==14?0:expected==55?0x9cb1bf:-1;
        if(id==1){
            auto ob=ids.at(r.i());
            check(ob.cls==expected,"incorrect back-reference");return ob.value;
        }
        check(id==int(ids.size()) && id<16000000,"invalid object id");
        ids.push_back({});
        auto cls=r.i();int val=0;
        check(cls==expected || expected==14,"unexpected fragment object");
        switch(expected){
            case 14:{
                Pose pose;pose.parse(r,cls);
                val=int(poses.size());poses.push_back(pose);break;
            }
            case 54:{
                r.take(12);
                for(int j=0;j<3;j++)val=(val<<8)|int(clamp(r.f(),0.f,1.f)*255+0.5);
                r.take(32);break;
            }
            case 55:{
                auto flags=r.count(127);
                val=(flags&1)?pointer(r,54):0x9cb1bf;
                if(flags&32){
                    int slot=r.i();
                    if(slot==int(ids.size()) || slot==1){
                        r.p-=4;pointer(r,185);
                    }
                }
                for(int bit:{64,2,4,8})if(flags&bit)r.i();
                break;
            }
            case 185:{
                // Embedded asset metadata is skipped. Never open linked files.
                r.skipText();r.skipText();int n=r.count(100000);
                while(n--){
                    r.skipText();int embedded=r.i();r.skipText();
                    if(embedded){r.skipText();r.take(r.wide());r.align(4);}
                }
                break;
            }
            case 93:{
                Ref ref{xyz(r),xyz(r),translation(r),0};
                r.f();r.i();ref.rec=r.i();
                val=int(refs.size());refs.push_back(ref);break;
            }
            default:throw runtime_error("unknown reference");
        }
        ids[id]={expected,val};return val;
    }
    Fragments(File &file){
        auto s=file.index.at("LcOpNwdFragments");
        auto b=file.unpack(s.start,s.len,768ull<<20);
        Cursor r{b};
        auto n=r.count(4000000);rows.reserve(n);
        if(r.i()!=0)r.p-=4;
        try{
            for(int j=0;j<n;j++){
                r.expect(int(ids.size()));ids.push_back({});
                r.expect(13);r.d();
                int a=r.count(50000000);r.take(8);
                int seq=r.i(),pose=pointer(r,14),col=pointer(r,55),geo=pointer(r,93);
                check(geo>=0 && seq>=0,"missing geometry");
                rows.push_back({seq,a,pose,geo,col});
            }
            r.align(8);check(r.p==b.size(),"unexpected fragment trailer");
        }catch(const exception &e){
            throw runtime_error("fragment "+to_string(rows.size())+" at "+to_string(r.p)+": "+e.what());
        }
        vector<Object>().swap(ids);
    }
    Pose pose(const Frag &f)const{
        if(f.pose)return poses.at(f.pose);
        Pose p;p.t=refs.at(f.geo).center;return p;
    }
};
}
