// Local acceptance install from the actual DMG, never from the build directory.
import {execFileSync} from 'node:child_process';
import {homedir,tmpdir} from 'node:os';
import {mkdir,mkdtemp,rmdir,lstat} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
const here=fileURLToPath(new URL('.',import.meta.url));
const run=(cmd,...args)=>execFileSync(cmd,args,{stdio:'inherit'});
const dmg=join(here,'release/AIsysTwin-1.4.1-arm64.dmg');
const apps=join(homedir(),'Applications');
const app=join(apps,'AIsysTwin 1.4.1.app');
await mkdir(apps,{recursive:true});
try {
  await lstat(app);
  throw Error(`已存在 ${app}；停止安装以避免覆盖`);
} catch(e) {if(e.code!=='ENOENT')throw e;}
run('hdiutil','verify',dmg);
const mount=await mkdtemp(join(tmpdir(),'aisystwin-volume-'));
run('hdiutil','attach',dmg,'-readonly','-nobrowse','-mountpoint',mount);
try{
  const source=join(mount,'AIsysTwin.app');
  run('codesign','--verify','--deep','--strict',source);
  run('ditto',source,app);
  run('codesign','--verify','--deep','--strict',app);
}finally{
  run('hdiutil','detach',mount);
  await rmdir(mount);
}
console.log(`已安装 ${app}`);
