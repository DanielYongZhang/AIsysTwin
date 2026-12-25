import * as T from 'three';

// Website only: load detail near the point of interest and drop what is far away.
export function mountTiles({tiles,scene,camera,controls,renderer,origin,changes,draw,fetchTile,report}){
  const loaded=new Map(),busy=new Set(),budget=4000000;
  const boxes=tiles.map(t=>({...t,box:[t.box[0]-origin[0],t.box[1]-origin[1],t.box[2]-origin[0],t.box[3]-origin[1]]}));
  const extent=Math.max(...boxes.map(t=>t.box[2]))-Math.min(...boxes.map(t=>t.box[0]));
  const away=({box:[x0,y0,x1,y1]})=>Math.hypot(Math.max(x0-controls.target.x,0,controls.target.x-x1),Math.max(y0-controls.target.y,0,controls.target.y-y1));
  function build(model){
    const colors=new Float32Array(model.positions.length),positions=model.positions.slice(),index=model.indices.slice(),c=new T.Color();
    for(const p of model.parts){
      const s=changes[p.id]??{};
      c.set(s.color??p.color);
      for(let i=p.v*3;i<(p.v+p.n)*3;i+=3){
        c.toArray(colors,i);
        // Tiles share the overview's origin.
        positions[i]+=model.origin[0]-origin[0]+(s.x||0);positions[i+1]+=model.origin[1]-origin[1]+(s.y||0);positions[i+2]+=model.origin[2]-origin[2]+(s.z||0);
      }
      if(s.hidden)index.fill(p.v,p.start,p.start+p.length);
    }
    const g=new T.BufferGeometry();
    g.setAttribute('position',new T.BufferAttribute(positions,3));g.setAttribute('color',new T.BufferAttribute(colors,3));g.setIndex(new T.BufferAttribute(index,1));
    const mesh=new T.Mesh(g,new T.MeshStandardMaterial({vertexColors:true,flatShading:true,side:T.DoubleSide,roughness:.8}));
    mesh.userData.building=true;if(scene.userData.ghost)Object.assign(mesh.material,{transparent:true,opacity:.2,depthWrite:false});
    return mesh;
  }
  const drop=file=>{const m=loaded.get(file);scene.remove(m.mesh);m.mesh.geometry.dispose();m.mesh.material.dispose();loaded.delete(file);};
  async function update(){
    const distance=camera.position.distanceTo(controls.target);
    // Overview alone is enough from far away.
    const near=distance<extent*.55?boxes.map(t=>({...t,d:away(t)})).filter(t=>t.d<distance*.6).sort((a,b)=>a.d-b.d):[];
    const want=[];let sum=0;
    for(const t of near){if(sum+t.triangles>budget||want.length>=16)break;sum+=t.triangles;want.push(t);}
    const names=new Set(want.map(t=>t.file));
    for(const file of [...loaded.keys()])if(!names.has(file)&&!near.some(t=>t.file===file))drop(file);
    for(const t of want){
      if(loaded.has(t.file)||busy.has(t.file)||busy.size>=3)continue;
      busy.add(t.file);report(`正在加载细节 ${loaded.size}/${want.length}`);
      fetchTile(t.file).then(model=>{const mesh=build(model);loaded.set(t.file,{mesh});scene.add(mesh);draw();})
        .catch(()=>{}).finally(()=>{busy.delete(t.file);update();});
    }
    if(!busy.size)report(loaded.size?`已加载 ${loaded.size} 个细节分块`:'');
    draw();
  }
  let timer;
  controls.addEventListener('change',()=>{clearTimeout(timer);timer=setTimeout(update,250);});
  update();
  return {loaded};
}
