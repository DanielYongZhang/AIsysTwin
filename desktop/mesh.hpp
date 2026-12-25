#pragma once
#include "nwd.hpp"
#include <numeric>
namespace nwd {
// Packed render-vertex maps; normal-axis tokens are legal only for normals.
inline vector<int> tokens(Cursor &r,int n,int fresh,bool normals=false){
    check(n>0&&n<=5000000&&fresh<=n,"map length");
    vector<int> out;out.reserve(n);
    int next=0;
    while(int(out.size())<n){
        int code=r.get<uint8_t>();
        if(code<64){
            for(int k=0;k<=code;k++)out.push_back(next++);
        }else if(code<128 || (code>=224 && code<240)){
            int d=code<128?code-64:((code&15)<<8)+r.get<uint8_t>();
            check(d>0 && d<=int(out.size()),"map offset");
            int v=out[out.size()-d];out.push_back(v);
        }else if(code<192){
            check(!out.empty(),"empty repeat");
            int v=out.back();out.insert(out.end(),code-127,v);
        }else if(code==240){
            int v=r.get<uint8_t>()<<8;v+=r.get<uint8_t>();
            check(v<next,"map literal");out.push_back(v);
        }else if(normals&&code>=208&&code<=213)out.push_back(-1);
        else throw runtime_error("map opcode");
    }
    check(next==fresh && int(out.size())==n,"incomplete map");
    r.align(4);return out;
}
inline size_t packed(size_t n,int bits){return ((n*bits+31)/32)*4;}
struct Mesh {
    vector<Vec> v;
    vector<uint32_t> idx;
    void roundPart(Cursor &r,int type) {
        int s=r.i()&0xffff;
        Vec a=xyz(r),b=type==105?xyz(r):a,u=xyz(r),w=xyz(r);
        double radius=r.f();
        check(s>0 && s<=7 && radius>0,"empty cylinder");
        unsigned segments=1u<<(s<=3?s+2:s+1);
        for(unsigned i=0;i<segments;i++){
            double angle=i*6.283185307179586/segments;
            auto delta=(u*cos(angle)+w*sin(angle))*radius;
            v.push_back(a+delta);v.push_back(type==105?b+delta:a);
            unsigned j=i*2,k=(j+2)%(segments*2);
            idx.insert(idx.end(),{j,k,j+1});
            if(type==105)idx.insert(idx.end(),{j+1,k,k+1});
        }
    }
    void strips(Cursor &r,int width) {
        r.expect(101);r.expect(60);
        int n=r.count(3000000),fc=r.count(9000000);
        check(fc>0 && fc%3==0 && fc/3<=n,"invalid vertices");
        v.reserve(fc/3);
        for(int j=0;j<fc/3;j++)v.push_back(xyz(r));
        vector<int> vm;
        if(n!=fc/3)vm=tokens(r,n,fc/3);
        if(r.i()){
            r.expect(61);int slots=r.i(),m;
            if(slots==n){
                int len=r.count(2*n);r.take(len*4);m=len/2;
            }else{
                check(slots==-n,"uv");r.take(16);
                auto bits=r.count(65535);m=r.count(n);
                r.take(packed(m,(bits&255)+(bits>>8)));
            }
            if(m!=n)tokens(r,n,m);
        }
        if(r.i()){
            r.expect(100);r.expect(-n);
            int m=r.count(n);r.take(packed(m*3,width));
            if(m!=n)tokens(r,n,m,true);
        }
        if(r.i()){
            r.expect(58);r.expect(5634);r.expect(-n);
            int m=r.count(n);r.take(m*4);
            if(m!=n)tokens(r,n,m);
        }
        int strips=r.count(1600000),bits=r.count(31);r.expect(strips);
        vector<int> lens;
        int total=0,avail=0;uint64_t word=0;
        for(int j=0;j<strips;j++){
            if(avail<bits){word=(word<<32)|r.get<uint32_t>();avail+=32;}
            avail-=bits;
            int len=int((word>>avail)&((1ull<<bits)-1));
            check(len>=3 && len<=5000000-total,"strip length");
            lens.push_back(len);total+=len;
        }
        int count=r.count(5000000);
        check(total==(count?count:n),"corner count");
        vector<int> corners;
        if(count)corners=tokens(r,count,n);
        int pos=0;
        idx.reserve(3*(total-2*strips));
        for(int len:lens){
            uint32_t a=0,b=0;
            for(int j=0;j<len;j++,pos++){
                int c=count?corners[pos]:pos;
                uint32_t next=vm.empty()?c:vm.at(c);
                if(j>=2)idx.insert(idx.end(),{j%2?b:a,j%2?a:b,next});
                a=b;b=next;
            }
        }
    }
    void decode(const Bytes &bytes,int type,int width){
        Cursor r{bytes,8};
        if(type==94)strips(r,width);
        else roundPart(r,type);
        r.align(8);check(r.p==bytes.size(),"trailing mesh bytes");
    }
};
struct Geometry {
    int records=0,chunks=0;
    vector<int> types;
    vector<Mesh> meshes;
    map<int,int> classes;
    map<string,int> failures;
    Geometry(File &file){
        auto s=file.index.at("LcOpNwdGeometry");
        check(s.prefix==4 && s.tail>0 && uint64_t(s.tail)+4<=s.len,"bad TOC");
        auto end=s.start+s.len-s.tail;
        auto toc=file.unpack(end,s.tail,32<<20);
        Cursor r{toc};
        records=r.count(1000000);chunks=r.count(65536);
        vector<int> sizes;
        for(int i=0;i<chunks;i++)sizes.push_back(r.count(1<<20));
        Bytes data;size_t part=0,offset=0;
        uint64_t filePos=s.start+4;
        meshes.resize(records+1);types.resize(records+1);
        size_t storage=0;
        for(int rec=1;rec<=records;rec++){
            size_t len=r.count(64<<20);
            Bytes entry;entry.reserve(len);
            while(entry.size()<len){
                if(offset==data.size()){
                    auto compressed=sizes.at(part++);
                    check(filePos+compressed<=end,"bad chunk size");
                    data=file.unpack(filePos,compressed,65536);filePos+=compressed;offset=0;
                }
                size_t n=min(len-entry.size(),data.size()-offset);
                entry.insert(entry.end(),data.begin()+offset,data.begin()+offset+n);
                offset+=n;
            }
            Cursor h{entry};h.expect(100);int type=h.i();types[rec]=type;
            classes[type]++;
            if(type!=94 && type!=104 && type!=105)continue;
            for(int width:{8,16}){
                try{
                    Mesh m;m.decode(entry,type,width);
                    storage+=m.v.capacity()*sizeof(Vec)+m.idx.capacity()*4;
                    meshes[rec]=std::move(m);break;
                }catch(const runtime_error &err){
                    if(width==16)failures[err.what()]++;
                }
            }
            check(storage<2400ull*1024*1024,"geometry memory limit");
        }
        r.align(8);
        check(filePos==end && offset==data.size() && part==sizes.size() && r.p==toc.size(),"incomplete geometry stream");
    }
};
}
