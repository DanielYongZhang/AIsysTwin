// Independent v448 lizlib reader. Layout: https://ioextend.github.io/NwcIO/format-notes.html §2.2.
// clang++ -std=c++17 -O2 properties.cpp -lz -o properties
#include "nwd.hpp"
#include <cstdio>
#include <deque>
#include <filesystem>
using namespace nwd;

namespace {
constexpr int maxNodes=4000000, maxObjects=12000000;

// Large federations contain embedded files. Avoid holding the compressed
// source or copying the entire hierarchy at every vector capacity increase.
Bytes hierarchy(File &file){
    const auto s=file.index.at("LcOpNwdLogicalHierarchy");
    check(!s.prefix&&!s.tail,"unsupported hierarchy segment");
    constexpr size_t limit=512ull<<20, chunk=1<<20;
    Bytes data,src;
    data.reserve(limit);
    z_stream z{};
    check(inflateInit(&z)==Z_OK,"zlib unavailable");
    struct Cleanup {z_stream *z;~Cleanup(){inflateEnd(z);}} cleanup{&z};
    for(;;){
        if(!z.avail_in && z.total_in<s.len){
            src=file.read(s.start+z.total_in,min<uint64_t>(chunk,s.len-z.total_in));
            z.next_in=src.data();z.avail_in=uInt(src.size());
        }
        check(z.total_out<limit,"hierarchy exceeds size budget");
        data.resize(min<size_t>(limit,z.total_out+chunk));
        z.next_out=data.data()+z.total_out;z.avail_out=uInt(data.size()-z.total_out);
        auto status=inflate(&z,Z_NO_FLUSH);
        if(status==Z_STREAM_END)break;
        check(status==Z_OK,"invalid hierarchy stream");
    }
    check(z.total_in==s.len,"extra bytes after hierarchy");
    data.resize(z.total_out);
    return data;
}

// Keep TSV fields on a single line; never truncate in a UTF-8 character.
string text(Cursor &r){
    int n=r.i();
    check(n>=-1,"invalid string length");
    if(n<=0)return {};
    auto pos=r.take(n);r.align(4);
    string s;
    for(int i=0;i<n;){
        auto p=r.b.data()+pos+i;
        int c=*p, len=c<128?1:c>=194&&c<=223?2:c>=224&&c<=239?3:c>=240&&c<=244?4:0;
        check(len && len<=n-i,"invalid UTF-8");
        for(int j=1;j<len;j++)check((p[j]&192)==128,"invalid UTF-8");
        check(!(c==224&&p[1]<160) && !(c==240&&p[1]<144) && !(c==244&&p[1]>143),"invalid UTF-8");
        if(s.size()+len>4096)break;
        if(c==237 && p[1]>=160)s+="\xef\xbf\xbd";
        else if(c<32 || c==127 || (c==194&&p[1]==133) ||
                (c==226&&p[1]==128&&(p[2]==168||p[2]==169)))s+=' ';
        else s.append((const char*)p,len);
        i+=len;
    }
    return s;
}
void append(string &dst,const string &v){
    if(v.empty() || dst.size()+v.size()+(dst.empty()?0:2)>4096)return;
    if(!dst.empty())dst+="; ";
    dst+=v;
}
void finish(Cursor &r){
    r.align(8);check(r.p==r.b.size(),"unexpected trailer");
}
struct Pair {string label,internal;};
struct Object {int cls=0,index=0;};
struct Reader {
    Cursor r;
    vector<Object> ids=vector<Object>(100);
    deque<Pair> labels{{}};
    explicit Reader(const Bytes &b):r{b}{}
    int peek(int offset=0){
        auto t=r;t.take(offset);return t.i();
    }
    int begin(int id){
        check(id==int(ids.size()) && id<maxObjects,"bad object id");
        ids.push_back({});return r.i();
    }
    Object ref(){
        auto o=ids.at(r.i());check(o.cls!=0,"unfinished reference");return o;
    }
    int key(){
        int id=r.i();
        if(!id)return 0;
        if(id==1){
            auto o=ref();check(o.cls==52,"bad key reference");return o.index;
        }
        check(begin(id)==52,"bad key");
        auto a=text(r),b=text(r);
        if(a.empty())a=b;
        ids[id]={52,int(labels.size())};
        labels.push_back({std::move(a),std::move(b)});
        return ids[id].index;
    }
    string value(){
        int type=r.i();
        switch(type){
        case 0:return {};
        case 1:case 6:case 7:case 10:case 11:case 12:case 13:{
            string s;
            for(int n=type==12?3:type==13?2:1;n--;){
                char buf[48];snprintf(buf,sizeof buf,"%.15g",r.d());
                if(!s.empty())s+=',';
                s+=buf;
            }
            return s;
        }
        case 2:case 3:return to_string(r.i());
        case 4:case 9:return text(r);
        case 5:case 15:return to_string(int64_t(r.wide()));
        case 8:return labels[key()].label;
        default:throw runtime_error("unknown value "+to_string(type));
        }
    }
    void doubles(int n){r.align(8);r.take(8*n);}
    void asset(){
        int id=r.i();
        if(id==1 && peek()>=100 && peek()<int(ids.size()) && ids[peek()].cls==185){ref();return;}
        if(id!=int(ids.size()) || peek()!=185)return; // shared asset index
        begin(id);
        r.skipText();r.skipText();int n=r.count(100000);
        while(n--){
            r.skipText();int embedded=r.i();r.skipText();
            if(embedded){r.skipText();r.take(r.wide());r.align(4);}
        }
        ids[id]={185,0};
    }
    string body(int cls){
        switch(cls){
        case 86:{
            r.skipText();key();r.i();
            int n=r.count(100000);string s;
            while(n--){
                const auto &name=labels[key()].label;
                auto v=value();
                if(!name.empty()&&!v.empty())append(s,name+"="+v);
            }
            return s;
        }
        case 66:case 70:case 76:{
            auto s=text(r);const auto &k=labels[key()].label;r.i();
            if(cls==66)s=to_string(int64_t(r.wide()));
            if(cls==76)s=text(r);
            return k.empty()||s.empty()?string():k+"="+s;
        }
        case 79:{
            r.skipText();key();r.i();
            int n=r.count(100000);
            while(n--){r.skipText();r.skipText();key();r.expect(0);}
            break;
        }
        case 92:
            r.skipText();key();r.take(8);
            for(int j=0;j<4;j++)r.skipText();
            r.align(8);r.take(16);
            for(int j=0;j<4;j++)r.skipText();
            break;
        case 180:r.skipText();r.expect(0);r.expect(0);r.take(16);break;
        case 31:{
            auto name=text(r);
            if((peek()==int(ids.size())&&peek(4)==52) ||
               (peek()==1&&peek(4)>=100&&peek(4)<int(ids.size())&&ids[peek(4)].cls==52)){
                key();r.expect(0);doubles(14);
            }else doubles(15);
            if(!name.empty())return "Material="+name;
            break;
        }
        case 39:case 40:case 41:
            r.skipText();key();r.i();
            doubles(cls==39?12:cls==40?3:7);
            if(cls==39)r.count(1);
            break;
        case 200:r.skipText();r.take(8);asset();break;
        default:throw runtime_error("unknown attribute "+to_string(cls));
        }
        return {};
    }
};

// Every null slot consumes one external root in *stored* order, before
// expanding shared subtrees. A damaged stream cannot shift later bindings.
struct External {
    File &file;
    struct Chunk {uint64_t pos;int len,roots;};
    vector<Chunk> chunks;
    size_t nextChunk=0,total=0;
    deque<string> pending;
    External(File &f,Cursor &header):file(f){
        int k=header.count(100000);
        if(!k)return;
        auto s=f.index.at("LcOaPartitionProps");
        check(s.prefix==4 && s.tail>0 && s.len>=4+uint64_t(s.tail),"bad property segment");
        auto end=s.start+s.len-s.tail;
        auto prefix=f.read(s.start,4);
        Cursor{prefix}.expect(0);
        auto toc=f.unpack(end,s.tail,1<<20);
        Cursor t{toc};t.expect(k);
        uint64_t pos=s.start+4;
        for(int i=0;i<k;i++){
            int n=header.count(maxObjects),len=t.count(64<<20);
            total+=n;
            check(pos+len<=end && total<=maxObjects,"property size limit");
            chunks.push_back({pos,len,n});pos+=len;
        }
        finish(t);check(pos==end,"wrong property lengths");
    }
    void consume(string &summary){
        while(pending.empty()){
            check(nextChunk<chunks.size(),"missing external property");
            auto [pos,len,n]=chunks[nextChunk++];
            auto b=file.unpack(pos,len,128<<20);
            Reader a(b);
            try{
                size_t budget=128<<20;
                while(n--){
                    int cls=a.begin(a.r.i());
                    auto s=a.body(cls);
                    size_t bytes=s.size()+sizeof(string);
                    check(bytes<=budget,"property text limit");budget-=bytes;
                    pending.push_back(std::move(s));
                }
                finish(a.r);
            }catch(const exception &e){
                throw runtime_error("property stream "+to_string(nextChunk-1)+" at "+to_string(a.r.p)+": "+e.what());
            }
        }
        append(summary,pending.front());
        pending.pop_front();
    }
};
struct Node {
    string name,summary;
    int label=0;
    vector<int> children;
};
struct Tree:Reader {
    deque<Node> nodes{{}};
    deque<string> attrs{{}};
    External props;
    size_t textBudget=384<<20;
    size_t slot=0;
    int seq=0,expanded=0;
    size_t outputBudget=1ull<<30;
    Tree(const Bytes &b,File &f):Reader(b),props(f,r){}
    void account(size_t bytes){
        check(bytes<=textBudget,"hierarchy text limit");textBudget-=bytes;
    }
    void attribute(Node &node){
        int id=r.i();
        if(!id){props.consume(node.summary);slot++;return;}
        if(id==1){
            auto o=ref();check(o.cls==-1,"bad attribute reference");
            append(node.summary,attrs[o.index]);return;
        }
        int cls=begin(id);
        auto s=body(cls);
        append(node.summary,s);
        ids[id]={-1,0};
        if(!s.empty()){
            account(s.size()+sizeof(string));
            ids[id].index=int(attrs.size());attrs.push_back(std::move(s));
        }
    }
    void trailer(){
        r.expect(2);int n=r.count(100000);
        while(n--){
            int id=r.i();
            if(id==1){check(ref().cls==27,"bad light");continue;}
            check(begin(id)==27,"unsupported light");r.expect(1);asset();
            doubles(12);
            // Short lights end immediately before another light or before
            // the last three coordinates and a loader-plugin identifier.
            bool shortLight=false;
            if(n){
                shortLight=(peek()==int(ids.size())&&peek(4)==27) ||
                    (peek()==1&&peek(4)>=100&&peek(4)<id&&ids[peek(4)].cls==27);
            }else if(peek(28)>0 && peek(28)<512){
                auto probe=r;probe.take(28);
                auto loader=probe.str();
                shortLight=loader.rfind("LcNwcLoaderPlugin:",0)==0 ||
                           loader.rfind("lcodp",0)==0 || loader.rfind("nwexport",0)==0;
            }
            if(!shortLight)doubles(1);
            ids[id]={27,0};
        }
        doubles(3);r.i();r.skipText();r.take(12);doubles(6);
        r.i();r.skipText();r.i();r.skipText();doubles(7);
        int last=r.i();
        if(last!=0 || peek()!=2)r.i();
    }
    void children(Node &parent,int depth){
        check(depth<256,"hierarchy too deep");
        int count=r.count(maxNodes);
        while(count--){
            int id=r.i();
            if(id==1){
                auto o=ref();check(o.cls==22||o.cls==53||o.cls==32,"bad node reference");
                parent.children.push_back(o.index);continue;
            }
            int cls=begin(id);
            check(cls==22||cls==53||cls==32,"unknown node");
            if(cls==32)r.skipText();
            int idx=int(nodes.size());check(idx<maxNodes,"too many nodes");
            auto &node=nodes.emplace_back();
            node.name=text(r);node.label=key();r.take(8);
            check(node.label || (cls==53&&!node.name.empty()),"missing node identity");
            int n=r.count(100000);
            while(n--)attribute(node);
            account(node.name.size()+node.summary.size());
            if(cls!=22)children(node,depth+1);
            if(cls==32)trailer();
            ids[id]={cls,idx};
            parent.children.push_back(idx);
        }
    }
    void parse(){
        try{
            r.expect(100);ids.push_back({});
            children(nodes.front(),0);
            r.expect(1);finish(r);
            check(slot==props.total,"unmatched external properties");
        }catch(const exception &e){
            throw runtime_error("hierarchy at "+to_string(r.p)+", stored nodes "+to_string(nodes.size())+": "+e.what());
        }
        vector<Object>().swap(ids);
        attrs.clear();
    }
    // A small stored DAG can expand to an enormous result. Validate before
    // opening the destination, including depth through back-references.
    void measure(int index=0,int depth=0){
        check(depth<=256 && expanded<maxNodes,"expanded tree too large");
        ++expanded;
        const auto &node=nodes[index];
        const auto &key=labels[node.label];
        size_t bytes=24+(node.name.empty()?key.label:node.name).size()
                     +key.internal.size()+node.summary.size();
        check(bytes<=outputBudget,"expanded TSV exceeds size limit");
        outputBudget-=bytes;
        for(int i:node.children)measure(i,depth+1);
    }
    void write(ostream &out,int index=0,int parent=-1){
        int current=seq++;
        const auto &node=nodes[index];
        const auto &key=labels[node.label];
        out<<current<<'\t'<<parent<<'\t'<<(node.name.empty()?key.label:node.name)
           <<'\t'<<key.internal<<'\t'<<node.summary<<'\n';
        for(int i:node.children)write(out,i,current);
    }
};
}
int main(int argc,char **argv){
    try{
        check(argc==3,"usage: properties SOURCE.nwd OUTPUT.tsv");
        File f(argv[1]);
        auto bytes=hierarchy(f);
        Tree tree(bytes,f);tree.parse();
        Bytes().swap(bytes);
        tree.measure();
        namespace fs=std::filesystem;
        check(!fs::exists(argv[2])||!fs::equivalent(argv[1],argv[2]),"cannot overwrite source");
        ofstream out(argv[2],ios::binary);
        out.exceptions(ios::badbit|ios::failbit);
        tree.write(out);out.close();
        cerr<<tree.seq<<" nodes ("<<tree.nodes.size()<<" stored), "<<tree.slot<<" external slots\n";
    }catch(const exception &e){
        cerr<<"properties: "<<e.what()<<'\n';return 1;
    }
}
