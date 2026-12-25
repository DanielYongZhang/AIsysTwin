import {build} from 'esbuild';
import {readFile,writeFile,mkdir,copyFile,cp,rm,symlink} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
process.chdir(fileURLToPath(new URL('.',import.meta.url)));
const run=(cmd,...args)=>execFileSync(cmd,args,{stdio:'inherit'});
const acceptance=process.argv.includes('--acceptance');
const app=`build/${acceptance?'acceptance':'stage'}/AIsysTwin.app`,bin=`${app}/Contents/MacOS`,res=`${app}/Contents/Resources`;
await mkdir(bin,{recursive:true});await mkdir(res,{recursive:true});await mkdir('release',{recursive:true});
const html=(await readFile('window.html','utf8')).replace('/*STYLE*/',await readFile('workbench.css','utf8'));
const bundle=await build({absWorkingDir:process.cwd(),entryPoints:['viewer.mjs'],bundle:true,write:false,target:'safari17',minify:true,charset:'utf8',define:{ACCEPTANCE:String(acceptance)}});
// Three.js for generated applications, injected into their sandbox only when used.
const three=await build({stdin:{contents:`import * as T from 'three';import {OrbitControls} from 'three/addons/controls/OrbitControls.js';globalThis.THREE={...T,OrbitControls};`,resolveDir:process.cwd()},bundle:true,write:false,target:'safari17',minify:true,charset:'utf8',format:'iife'});
const script=out=>out.outputFiles[0].text.replace(/<\/script/gi,'<\\/script').replace(/<!--/g,'<\\!--');
await writeFile(`${res}/window.html`,html.replace('/*THREE*/',()=>script(three)).replace('/*BUNDLE*/',()=>script(bundle)));
await copyFile('../node_modules/three/LICENSE',`${res}/Three-LICENSE.txt`);
for(const name of ['copilot-bridge.mjs','copilot-plan.mjs','tools.mjs','site-server.mjs','site-readme.md','ifc-read.mjs'])await copyFile(name,`${res}/${name}`);
await mkdir(`${res}/web-ifc`,{recursive:true});
for(const name of ['web-ifc-api-node.js','web-ifc-node.wasm','package.json','LICENSE.md'])await copyFile(`../node_modules/web-ifc/${name}`,`${res}/web-ifc/${name}`);
// Everything the app needs at run time travels with it: Node, the Copilot CLI (unmodified) and its SDK.
const runtime=`${res}/runtime`,modules='../node_modules';
await rm(runtime,{recursive:true,force:true});await rm(`${res}/copilot.json`,{force:true});await mkdir(`${runtime}/node_modules/@microsoft`,{recursive:true});
const linked=execFileSync('otool',['-L',process.execPath],{encoding:'utf8'}).split('\n').slice(1).map(s=>s.trim().split(' ')[0]).filter(Boolean);
if(linked.some(s=>!/^\/(usr\/lib|System)\//.test(s)))throw Error('当前 Node 依赖其他本机库，不能随应用分发。请用 nodejs.org 或 nvm 安装的 Node 构建');
await copyFile(process.execPath,`${runtime}/node`);
const nodeLicense=join(dirname(process.execPath),'../LICENSE');if(existsSync(nodeLicense))await copyFile(nodeLicense,`${runtime}/node-LICENSE.txt`);
const cli=`${modules}/@github/copilot-${process.platform}-${process.arch}`,sdk=`${modules}/@microsoft/copilot-sdk`;
if(existsSync(cli)&&existsSync(sdk)){
  await cp(cli,`${runtime}/copilot`,{recursive:true,dereference:true});
  const seen=new Set(),add=async name=>{
    if(seen.has(name))return;seen.add(name);
    await cp(`${modules}/${name}`,`${runtime}/node_modules/${name}`,{recursive:true,dereference:true,filter:p=>!/\/(docs|src|test)$/.test(p)});
    for(const next of Object.keys(JSON.parse(await readFile(`${modules}/${name}/package.json`,'utf8')).dependencies??{}))await add(next);
  };
  await add('@microsoft/copilot-sdk');
}else console.warn('未安装 Copilot 组件，构建出的应用没有 AI 助手。运行 npm install 后重试');
for(const [from,to] of [['../LICENSE','LICENSE.txt'],['../THIRD-PARTY-NOTICES.md','THIRD-PARTY-NOTICES.md']])if(existsSync(from))await copyFile(from,`${res}/${to}`);
await writeFile(`${app}/Contents/Info.plist`,`<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleName</key><string>AIsysTwin</string>
<key>CFBundleIdentifier</key><string>com.aisystwin.desktop${acceptance?'.acceptance':''}</string>
<key>CFBundleShortVersionString</key><string>1.4.1</string>
<key>CFBundleVersion</key><string>14</string>
<key>NSAppTransportSecurity</key><dict><key>NSAllowsArbitraryLoads</key><true/></dict>
<key>CFBundleExecutable</key><string>AIsysTwin</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>LSMinimumSystemVersion</key><string>14.0</string>
<key>NSHighResolutionCapable</key><true/>
<key>CFBundleDocumentTypes</key><array>
<dict><key>CFBundleTypeName</key><string>AIsysTwin Project</string>
<key>CFBundleTypeExtensions</key><array><string>aistwin</string></array>
<key>CFBundleTypeRole</key><string>Editor</string></dict>
<dict><key>CFBundleTypeName</key><string>Navisworks Document</string>
<key>CFBundleTypeExtensions</key><array><string>nwd</string></array>
<key>CFBundleTypeRole</key><string>Viewer</string><key>LSHandlerRank</key><string>Alternate</string></dict>
<dict><key>CFBundleTypeName</key><string>IFC Model</string>
<key>CFBundleTypeExtensions</key><array><string>ifc</string></array>
<key>CFBundleTypeRole</key><string>Viewer</string><key>LSHandlerRank</key><string>Alternate</string></dict>
</array></dict></plist>`);
run('clang++','-std=c++17','-mmacosx-version-min=14','-O3','convert.cpp','-lz','-o',`${bin}/convert`);
run('clang++','-std=c++17','-mmacosx-version-min=14','-O3','properties.cpp','-lz','-o',`${bin}/properties`);
run('swiftc',...(acceptance?['-D','ACCEPTANCE']:[]),'-target','arm64-apple-macosx14.0','-O','main.swift','Store.swift','Workspace.swift','Twin.swift','Copilot.swift','Feed.swift','Files.swift','Driver.swift','-o',`${bin}/AIsysTwin`);
run('codesign','--force','--sign','-',`${bin}/properties`);
run('codesign','--force','--sign','-',`${bin}/convert`);
run('codesign','--force','--sign','-',app);
run('codesign','--verify','--strict','--deep',app);
if(process.argv.includes('--dmg')&&!acceptance){
  await rm('build/stage/Applications',{force:true});await symlink('/Applications','build/stage/Applications');
  run('hdiutil','create','-ov','-format','UDZO','-volname','AIsysTwin 1.4.1','-srcfolder','build/stage','release/AIsysTwin-1.4.1-arm64.dmg');
}
