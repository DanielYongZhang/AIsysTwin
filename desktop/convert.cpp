#include "mesh.hpp"
#include <iomanip>
using namespace nwd;

// A preview LOD keeps complete surfaces of selected fragments, never randomly
// deletes triangles. Original fragment ordinals remain stable within a source.
struct Candidate {int id; double score;Vec center;};
struct Bounds {
    Vec lo{1e30,1e30,1e30},hi{-1e30,-1e30,-1e30};
    void add(Vec v){
        check(isfinite(v.dot(v)) && v.dot(v)<1e40,"invalid position");
        lo={min(v.x,lo.x),min(v.y,lo.y),min(v.z,lo.z)};
        hi={max(v.x,hi.x),max(v.y,hi.y),max(v.z,hi.z)};
    }
};
void convert(const char *path,const char *dst,int focus,bool serve){
    File file(path);
    Fragments fr(file);
    Geometry g(file);
    vector<Candidate> choices;
    uint64_t allTriangles=0;
    int mismatch=0,skipped=0,farAway=0;
    for(size_t i=0;i<fr.rows.size();i++){
        auto &f=fr.rows[i];auto &ref=fr.refs.at(f.geo);
        auto &m=g.meshes.at(ref.rec);
        if(m.idx.empty()){skipped++;continue;}
        if(int(m.idx.size()/3)!=f.primitives){mismatch++;continue;}
        allTriangles+=f.primitives;
        Pose p=fr.pose(f);
        Vec d=ref.hi-ref.lo,center=p.apply((ref.hi+ref.lo)*0.5);
        double x=abs(d.x)*sqrt(p.x.dot(p.x)),y=abs(d.y)*sqrt(p.y.dot(p.y)),z=abs(d.z)*sqrt(p.z.dot(p.z));
        double score=(x*y+y*z+x*z)/pow(8.+f.primitives,0.52);
        check(isfinite(score) && isfinite(center.dot(center)),"invalid bounds");
        choices.push_back({int(i),score,center});
    }
    check(!choices.empty(),"no verified surfaces");
    // Robust frame: remote survey origins must not compress the site to a pixel.
    Bounds core;
    for(auto axis:{&Vec::x,&Vec::y,&Vec::z}){
        vector<double> a; a.reserve(choices.size());
        for(auto &c:choices)a.push_back(c.center.*axis);
        sort(a.begin(),a.end());
        size_t trim=a.size()/1000;
        core.lo.*axis=a[trim];core.hi.*axis=a[a.size()-1-trim];
    }
    Vec anchor=(core.hi+core.lo)*0.5;
    double span=max(1.,sqrt((core.hi-core.lo).dot(core.hi-core.lo)));
    const Vec origin=anchor;
    vector<size_t> pages{0};
    if(serve){
        // Partition in source order *before* the preview sort. Keep a stable
        // (fragment, node, page) directory even for fragments without a mesh.
        ofstream mapFile(string(dst)+".index",ios::binary);
        mapFile.exceptions(ios::failbit|ios::badbit);
        size_t triangles=0,vertices=0,offset=0;
        for(size_t i=0;i<fr.rows.size();i++){
            const auto &f=fr.rows[i];
            uint32_t pair[]={uint32_t(f.seq),0};
            if(offset<choices.size() && size_t(choices[offset].id)==i){
                size_t count=g.meshes[fr.refs[f.geo].rec].v.size();
                check(count<=2000000 && f.primitives<=2000000,"individual mesh above page budget");
                if(triangles+f.primitives>2000000 || vertices+count>2000000 || offset-pages.back()>=120000){
                    pages.push_back(offset);triangles=vertices=0;
                }
                pair[1]=uint32_t(pages.size());
                triangles+=f.primitives;vertices+=count;offset++;
            }
            mapFile.write((const char*)pair,sizeof(pair));
        }
        check(offset==choices.size(),"page coverage mismatch");
        mapFile.close();
    }
    pages.push_back(choices.size());
    const auto ordered=choices;
    vector<char> overview(fr.rows.size(),0);
    size_t page=0;
    // Spatial detail tile: fragments the overview left out, best-ranked first.
    bool tile=false;double tx0=0,ty0=0,tx1=0,ty1=0;int budget=2000000;
    cout<<setprecision(12);
    for(;;){
    choices=ordered;anchor=origin;farAway=0;
    size_t begin=0,end=choices.size();
    if(page){
        begin=pages.at(page-1);end=pages.at(page);
        anchor=choices[begin].center;
    }
    if(focus>=0){
        auto it=find_if(choices.begin(),choices.end(),[&](auto c){return c.id==focus;});
        check(it!=choices.end(),"fragment not available");
        anchor=it->center;
        for(auto &c:choices){
            auto delta=c.center-anchor;
            c.score=c.id==focus?1e300:1./(1+delta.dot(delta));
        }
    }
    if(tile){
        choices.erase(remove_if(choices.begin(),choices.end(),[&](auto &c){
            return overview[c.id]||c.center.x<tx0||c.center.x>=tx1||c.center.y<ty0||c.center.y>=ty1;
        }),choices.end());
        begin=0;end=choices.size();
    }
    if(!page)sort(choices.begin(),choices.end(),[](auto &a,auto &b){
        return a.score==b.score?a.id<b.id:a.score>b.score;
    });
    vector<int> keep;
    int triangles=0,vertices=0;
    for(size_t j=begin;j<end;j++){
        auto &c=choices[j];
        auto &f=fr.rows[c.id];auto &m=g.meshes[fr.refs[f.geo].rec];
        Vec delta=c.center-anchor;
        if(!page && delta.dot(delta)>span*span*9){farAway++;continue;}
        if(f.primitives+triangles>budget || vertices+m.v.size()>2000000 || keep.size()>=120000)continue;
        keep.push_back(c.id);triangles+=f.primitives;vertices+=int(m.v.size());
    }
    if(page)check(keep.size()==end-begin,"missing page fragments");
    if(!page && focus<0 && !tile)for(int id:keep)overview[id]=1;
    if(tile && keep.empty())cout<<"{\"pages\":"<<pages.size()-1<<",\"triangles\":0}"<<endl;
    else{
    check(!keep.empty() && (focus<0 || keep[0]==focus),"fragment above preview budget");
    ofstream out(dst,ios::binary);
    out.exceptions(ios::failbit|ios::badbit);
    auto u=[&](uint32_t x){out.write((char*)&x,4);};
    auto real=[&](float x){out.write((char*)&x,4);};
    u(0x31545341);u(g.records);u(fr.rows.size());u(choices.size());
    u(keep.size());u(triangles);u(vertices);u(skipped);u(mismatch);u(farAway);
    u(allTriangles&0xffffffff);u(allTriangles>>32);
    for(auto d:{anchor.x,anchor.y,anchor.z})out.write((char*)&d,8);
    Bounds world;
    for(auto id:keep){
        auto &f=fr.rows[id];auto rec=fr.refs[f.geo].rec;
        auto &m=g.meshes[rec];auto p=fr.pose(f);
        u(id);u(f.seq);u(rec);u(f.color);u(m.v.size());u(m.idx.size());
        for(auto v:m.v){
            auto q=p.apply(v)-anchor;world.add(q);
            real(q.x);real(q.y);real(q.z);
        }
        out.write((char*)m.idx.data(),m.idx.size()*4);
    }
    out.close();
    cout<<"{\"page\":"<<page<<",\"pages\":"<<pages.size()-1<<",\"records\":"<<g.records<<",\"fragments\":"<<fr.rows.size()
        <<",\"eligible\":"<<choices.size()<<",\"skipped\":"<<skipped<<",\"mismatch\":"<<mismatch
        <<",\"distant\":"<<farAway<<",\"sourceTriangles\":"<<allTriangles
        <<",\"previewFragments\":"<<keep.size()<<",\"triangles\":"<<triangles<<",\"vertices\":"<<vertices
        <<",\"bounds\":["<<world.lo.x<<","<<world.lo.y<<","<<world.lo.z<<","<<world.hi.x<<","<<world.hi.y<<","<<world.hi.z<<"],\"core\":["<<core.lo.x<<","<<core.lo.y<<","<<core.lo.z<<","<<core.hi.x<<","<<core.hi.y<<","<<core.hi.z<<"]}"<<endl;
    }
    tile=false;budget=2000000;
    long command=0;bool more=false;
    while(serve && (cin>>command>>focus)){
        if(command!=-2){more=true;break;}
        // World bounds of one fragment, or of every fragment in a node range.
        int last,only;check(bool(cin>>last>>only),"invalid range");
        Bounds box;size_t count=0;int first=-1;
        for(auto &c:ordered){
            auto &f=fr.rows[c.id];
            if(only>=0?c.id!=only:(f.seq<focus||f.seq>=last))continue;
            auto &ref=fr.refs[f.geo];auto p=fr.pose(f);
            for(int k=0;k<8;k++)box.add(p.apply({k&1?ref.hi.x:ref.lo.x,k&2?ref.hi.y:ref.lo.y,k&4?ref.hi.z:ref.lo.z}));
            if(!count++)first=c.id;
        }
        cout<<"{\"pages\":"<<pages.size()-1<<",\"count\":"<<count<<",\"first\":"<<first;
        if(count)cout<<",\"bounds\":["<<box.lo.x<<","<<box.lo.y<<","<<box.lo.z<<","<<box.hi.x<<","<<box.hi.y<<","<<box.hi.z<<"]";
        cout<<"}"<<endl;
    }
    if(!more)break;
    if(command==-3){
        check(bool(cin>>tx0>>ty0>>tx1>>ty1>>budget) && budget>0 && budget<=2000000,"invalid tile");
        tile=true;page=0;focus=-1;
    }else{
        check(command>=0 && size_t(command)<pages.size() && (!command||focus<0),"invalid page");
        page=size_t(command);
    }
    }
}
int main(int argc,char **argv){
    try{
        check(argc==3||argc==4,"usage: convert SOURCE.nwd OUTPUT.atmesh [fragment]");
        check(string(argv[2]).size()>7 && string(argv[2]).substr(strlen(argv[2])-7)==".atmesh","expected .atmesh");
        check(!ifstream(argv[2]).good(),"destination exists");
        bool serve=argc==4 && string(argv[3])=="--serve";
        convert(argv[1],argv[2],argc==4&&!serve?stoi(argv[3]):-1,serve);
    }catch(const exception &e){cerr<<e.what()<<endl;return 1;}
}
