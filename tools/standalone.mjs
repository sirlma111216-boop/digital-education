// Build a data-free offline viewer/editor. Pass an output path outside the repo.
import { build } from "vite";
import fs from "node:fs";
import path from "node:path";
const dest=path.resolve(process.argv[2]);
if(!path.relative(process.cwd(),dest).startsWith("..")) throw Error("Choose an output folder outside the site");
const [bundle]=await build({
  configFile:false,publicDir:false,esbuild:{jsx:"automatic"},
  define:{"process.env.NODE_ENV":'"production"'},
  build:{
    write:false,lib:{entry:"tools/offline.tsx",name:"Offline",formats:["iife"]},
    assetsInlineLimit:2000000,reportCompressedSize:false
  }
});
const get=ext=>{
  const file=bundle.output.find(f=>f.fileName.endsWith(ext));
  return file.code??file.source;
};
const html=`<!doctype html><html lang="ko"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' 'wasm-unsafe-eval'; style-src 'unsafe-inline'; connect-src data:; base-uri 'none'; form-action 'none'">
<title>디지털교육 · 교수자 성적 관리</title>
<style>body{margin:0;background:#f8f8f3}${get(".css")}</style></head>
<body><div id="root"></div><script>${get(".js").replace(/<\/script/gi,"<\\/script")}<\/script></body></html>`;
fs.writeFileSync(dest,html);
