// Three-dimensional equipment, in metres, X forward, base at z=0. 'main' takes the user's colour.
const box=(x,y,z,l,w,h,c='main')=>({s:'box',at:[x,y,z],size:[l,w,h],c});
const cyl=(x,y,z,r,h,c='main',r2=r)=>({s:'cyl',at:[x,y,z],r,r2,h,c});
const bar=(a,b,t,c='main')=>({s:'bar',a,b,t,c});
const ball=(x,y,z,r,c='main')=>({s:'ball',at:[x,y,z],r,c});
const dark='#2b333b',light='#f1f4f7',glass='#6f9ab8',steel='#98a4af',yellow='#f4c430',tyre='#1d2125';
const wheels=(xs,y,r=.5)=>xs.flatMap(x=>[-y,y].map(k=>({s:'wheel',at:[x,k,r],r,h:.35,c:tyre})));
const legs=(x,y,h,t,c='main')=>[-x,x].flatMap(a=>[-y,y].map(b=>box(a,b,h/2,t,t,h,c)));
export const library={
  quay_crane:{name:'岸桥',size:[60,18,42],color:'#2f7fd6',parts:[...legs(8,8,28,1.4),box(0,-8,14,16,1,1.2),box(0,8,14,16,1,1.2),box(-8,0,20,1,16,1.2),box(8,0,20,1,16,1.2),box(2,-3,29,58,1.2,2),box(2,3,29,58,1.2,2),bar([-6,0,29],[-4,0,41],1.2),bar([-4,0,41],[28,0,30],.5,steel),bar([-4,0,41],[-25,0,30],.5,steel),box(14,0,27,4,7,2,yellow),box(14,0,24,.3,.3,5,dark),box(14,0,20.5,6,2.4,.6,yellow),box(-18,0,32,9,7,4,light)]},
  gantry:{name:'龙门吊',size:[14,26,20],color:'#e8772e',parts:[...legs(5,12,18,1.1),box(0,-12,1,13,1.4,1.4),box(0,12,1,13,1.4,1.4),box(-2,0,18.8,1.2,26,2),box(2,0,18.8,1.2,26,2),box(0,3,17.5,5,4,1.6,yellow),box(0,3,13,.25,.25,8,dark),box(0,3,9,2.4,6,.6,yellow),box(5.5,-9,14,2,2.4,2.4,glass)]},
  agv:{name:'无人车',size:[15,3,4],color:'#19b8e0',parts:[box(0,0,1.1,15,2.8,.7),box(7,0,1.1,.4,2.9,.9,yellow),box(-7,0,1.1,.4,2.9,.9,yellow),box(0,0,2.8,12.2,2.44,2.6,'#d9822b'),...wheels([-5.4,-4,4,5.4],1.2,.55),cyl(7,1,1.9,.15,.7,dark)]},
  truck:{name:'卡车',size:[10,2.6,3.4],color:'#f29f2c',parts:[box(-1.2,0,2,7,2.5,2.3),box(3.9,0,1.8,2,2.4,2.2,light),box(4.65,0,2.2,.55,2.2,.9,glass),box(0,0,.75,9.6,1.2,.3,dark),...wheels([-3.6,-2.3,3.8],1.05,.5)]},
  car:{name:'小汽车',size:[4.6,1.8,1.5],color:'#5b8def',parts:[box(0,0,.65,4.6,1.8,.6),box(-.2,0,1.2,2.5,1.6,.55,glass),...wheels([-1.4,1.4],.8,.33)]},
  ship:{name:'船舶',size:[90,16,16],color:'#3b66a8',parts:[{s:'hull',at:[0,0,3],size:[90,16,6],c:'main'},...[-22,-9,4,17,30].map((x,i)=>box(x,0,8,11.8,13,4,['#c0563d','#3f8f6a','#d9a13b','#7a86b8','#c0563d'][i])),box(-36,0,10,8,12,9,light),box(-36,0,13.5,8.4,12.4,1.1,glass),cyl(-39,0,15.5,1.2,3,dark)]},
  charger:{name:'充电桩',size:[.8,.6,2],color:'#35c56b',parts:[box(0,0,.95,.75,.5,1.9),box(.38,0,1.4,.04,.36,.4,'#112a35'),box(0,0,.05,.9,.65,.1,dark),bar([.2,.27,1.1],[.2,.42,.5],.06,dark)]},
  gate:{name:'闸口',size:[6,16,5],color:'#ff9f43',parts:[box(0,0,4.7,5,16,.5),...[-7.5,0,7.5].map(y=>box(0,y,2.3,.5,.5,4.5,light)),box(0,-3.9,.6,.5,.5,1.2,yellow),bar([0,-3.9,1.1],[0,-.6,1.3],.14,'#e8413a'),box(0,3.6,.6,.5,.5,1.2,yellow),bar([0,3.6,1.1],[0,6.9,1.3],.14,'#e8413a'),box(1.2,0,1.3,2.4,1.5,2.6,glass)]},
  light:{name:'红绿灯',size:[1,4,6.5],color:'#4a5560',parts:[cyl(0,0,3.1,.12,6.2),bar([0,0,6],[0,3.2,6],.14),box(.05,3,5.4,.4,.5,1.5,dark),ball(.28,3,5.9,.17,'#ff4a3d'),ball(.28,3,5.4,.17,'#ffc53d'),ball(.28,3,4.9,.17,'#2fd37a')]},
  camera:{name:'摄像机',size:[1.6,1,6],color:'#e9eef2',parts:[cyl(0,0,2.9,.09,5.8,steel),bar([0,0,5.6],[.9,0,5.7],.09,steel),box(1.1,0,5.6,.8,.32,.3),cyl(1.55,0,5.6,.1,.12,dark)]},
  scale:{name:'地磅',size:[18,3.6,3],color:'#ffb020',parts:[box(0,0,.18,18,3.4,.36,'#5c6873'),box(0,-1.6,.42,18,.15,.18),box(0,1.6,.42,18,.15,.18),box(9.6,0,.09,1.6,3.4,.18,'#7c8791'),box(-9.6,0,.09,1.6,3.4,.18,'#7c8791'),box(4,3,1.4,2.6,2,2.8,light),box(4,2.02,1.7,1.8,.06,1,glass)]},
  door:{name:'卸料门',size:[.8,5,7],color:'#2f9bff',parts:[box(0,-2.6,3.6,.8,.4,7.2,steel),box(0,2.6,3.6,.8,.4,7.2,steel),box(0,0,7,.9,5.6,.6,steel),...[0,1,2,3,4].map(i=>box(0,0,.7+i*1.3,.25,4.8,1.18))]},
  arm:{name:'机械臂',size:[4,1.6,4.2],color:'#f28c28',parts:[cyl(0,0,.4,.8,.8,dark),cyl(0,0,1.1,.5,.7),bar([0,0,1.4],[-.6,0,3.3],.5),ball(-.6,0,3.3,.4,dark),bar([-.6,0,3.3],[1.7,0,3.7],.38),bar([1.7,0,3.7],[2.3,0,2.7],.24,steel),box(2.4,0,2.4,.6,.8,.25,dark)]},
  shredder:{name:'破碎机',size:[6,4,5],color:'#ff7a59',parts:[...legs(2.4,1.5,1.6,.35,steel),box(0,0,2.3,5.4,3.4,1.5),{s:'funnel',at:[0,0,4],size:[6,4,2],c:steel},cyl(3.2,0,2.3,.6,1.2,dark)]},
  grab:{name:'垃圾吊',size:[8,30,14],color:'#f4c430',parts:[box(-2.6,0,13,1,30,1.6),box(2.6,0,13,1,30,1.6),box(0,2,14,6.4,4,1.4,steel),bar([0,2,13],[0,2,6],.15,dark),ball(0,2,5.6,1,dark),...[0,1,2,3,4,5].map(i=>{const a=i*Math.PI/3;return bar([Math.cos(a),2+Math.sin(a),5.4],[Math.cos(a)*1.9,2+Math.sin(a)*1.9,3.2],.4,'#c94f38');})]},
  wash:{name:'洗车洗箱线',size:[20,6,5],color:'#19b8e0',parts:[box(0,0,.1,20,5.6,.2,'#5c6873'),...[-7,0,7].flatMap(x=>[box(x,-2.8,2.4,.5,.4,4.8),box(x,2.8,2.4,.5,.4,4.8),box(x,0,4.8,.5,6,.4)]),...[-3.5,3.5].flatMap(x=>[cyl(x,-2.2,2.2,.5,3.6,'#f15b8c'),cyl(x,2.2,2.2,.5,3.6,'#f15b8c')])]},
  container:{name:'集装箱',size:[12.2,2.44,2.6],color:'#c0563d',parts:[box(0,0,1.3,12.2,2.4,2.6),...[-5,-3,-1,1,3,5].map(x=>box(x,0,1.3,.16,2.5,2.4,'#8f3f2c'))]},
  tank:{name:'储罐',size:[12,12,12],color:'#dfe6ec',parts:[cyl(0,0,5.5,6,11),{s:'cone',at:[0,0,11.5],r:6,h:1,c:'#c4ced7'},cyl(0,0,.15,6.4,.3,'#8d979f')]},
  silo:{name:'筒仓',size:[6,6,18],color:'#dfe6ec',parts:[...legs(2,2,5,.4,steel),{s:'cone',at:[0,0,4],r:3,h:4,flip:true,c:'#c4ced7'},cyl(0,0,11.5,3,11),{s:'cone',at:[0,0,17.5],r:3,h:1,c:'#c4ced7'}]},
  chimney:{name:'烟囱',size:[8,8,80],color:'#e6e9ec',parts:[cyl(0,0,40,4,80,'main',2.6),cyl(0,0,72,2.95,3,'#e0503f',2.9),cyl(0,0,62,3.15,3,'#e0503f',3.1)]},
  cooling_tower:{name:'冷却塔',size:[30,30,36],color:'#d6dbe0',parts:[cyl(0,0,11,15,22,'main',9.5),cyl(0,0,29,9.5,14,'main',11)]},
  pump:{name:'水泵',size:[2.4,1,1.2],color:'#2f7fd6',parts:[box(0,0,.1,2.4,.9,.2,dark),{s:'wheel',at:[-.7,0,.65],r:.45,h:.5,c:'main'},{s:'lie',at:[.5,0,.65],r:.32,h:1.3,c:'main'},cyl(-.7,0,1.1,.16,.4,steel)]},
  fan:{name:'风机',size:[4,3,3.6],color:'#5aa9ff',parts:[box(0,0,.2,4,2.6,.4,dark),{s:'wheel',at:[-.6,0,1.9],r:1.4,h:1.2,c:'main'},{s:'lie',at:[1.2,0,1.5],r:.5,h:1.6,c:steel},box(-1.6,0,3,1,1.1,1.2)]},
  conveyor:{name:'输送带',size:[20,1.6,3],color:'#4a5560',parts:[...[-8,-3,2,7].flatMap(x=>[box(x,-.7,1.2,.2,.2,2.4,steel),box(x,.7,1.2,.2,.2,2.4,steel)]),box(0,0,2.6,20,1.5,.25),box(0,-.8,2.75,20,.12,.4,yellow),box(0,.8,2.75,20,.12,.4,yellow)]},
  transformer:{name:'变压器',size:[5,3.4,4],color:'#7f9a8a',parts:[box(0,0,1.6,3.4,2.2,2.6),...[-1.9,1.9].flatMap(x=>[-.6,0,.6].map(y=>box(x,y,1.5,.5,.3,2.2,'#6b8475'))),...[-1,0,1].map(x=>cyl(x,0,3.4,.16,1,'#a5553c')),box(0,0,.15,4,2.8,.3,dark)]},
  solar:{name:'光伏板',size:[4,2,1.4],color:'#1f3f77',parts:[{s:'tilt',at:[0,0,.95],size:[4,2,.08],tilt:22,c:'main'},box(-1.5,-.5,.35,.1,.1,.7,steel),box(1.5,-.5,.35,.1,.1,.7,steel),box(-1.5,.5,.55,.1,.1,1.1,steel),box(1.5,.5,.55,.1,.1,1.1,steel)]},
  tree:{name:'树木',size:[5,5,8],color:'#4f8f3f',parts:[cyl(0,0,1.3,.25,2.6,'#77573a'),ball(0,0,4.6,2.4),ball(.7,.5,6.2,1.6)]},
  lamp:{name:'路灯',size:[2,.6,9],color:'#8b98a5',parts:[cyl(0,0,4.4,.11,8.8),bar([0,0,8.7],[1.6,0,8.9],.1),box(1.7,0,8.8,.7,.3,.14,'#fff2c4')]}
};
// Which body suits each device type when the user asks for a solid instead of an icon.
export const bodyOf={berth:'ship',quay_crane:'quay_crane',gantry:'gantry',agv:'agv',charger:'charger',gate:'gate',light:'light',traffic_camera:'camera',camera:'camera',scale:'scale',door:'door',arm:'arm',shredder:'shredder',grab:'grab',wash:'wash',device:'pump'};
export const modelKey=v=>v==null||v===''?null:Object.hasOwn(library,v)?v:Object.keys(library).find(k=>library[k].name===v)??(()=>{throw Error(`设备库没有“${v}”，可用：${Object.entries(library).map(([k,m])=>`${k} ${m.name}`).join('、')}`);})();
