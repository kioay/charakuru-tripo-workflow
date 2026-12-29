// Exchange the current four views and the unrigged mesh exports with Tripo Studio.
import path from 'node:path';
import {zipStore,unzip} from './public/archive.mjs';
import {IMAGE_KEYS,slotOf,marksOf} from './public/app/steps/early-data.mjs';
import {adoptCandidate} from './public/production-files.mjs';
import {imageCount,hasCandidates} from './public/journey.mjs';
import {progressOf} from './scripts/store/progress.mjs';
import {loadProject} from './scripts/store/project-folder.mjs';
import {requestStore} from './scripts/requests/store.mjs';
import {updateCharacter} from './scripts/early-store.mjs';
import {inspectModel} from './scripts/tripo-receive.mjs';
import {studioRecord} from './scripts/studio-retry.mjs';
import {ApiError,attachment,readBody,sendJSON} from './server-api.mjs';

const parts=['head','body'];
const limit=150*1024**2;

async function exportViews(folder,res){
 const {project,files}=await loadProject(folder);
 const entries={},library=project.imageLibrary;
 for(const key of IMAGE_KEYS){
  const image=library?.versions.find(v=>v.id===library.slots[slotOf(key)]?.adopted);
  if(!image)throw new ApiError('not_ready');
  const [part,view]=key.split('-');
  const number=['front','left','right','back'].indexOf(view)+1;
  const suffix=path.extname(image.path).toLowerCase();
  if(!['.png','.jpg','.jpeg','.webp'].includes(suffix))throw new ApiError('invalid_project');
  entries[part+'/0'+number+'-'+view+suffix]=files.get(image.path);
 }
 const archive=zipStore(entries);
 res.writeHead(200,{'Content-Type':'application/zip','Content-Disposition':attachment(project.name+'-Studio','.zip'),'Cache-Control':'no-store'});
 res.end(Buffer.from(await archive.arrayBuffer()));
}

async function readMeshes(req){
 const raw=await readBody(req,2*limit+65536);
 const meshes=[];
 try{
  const form=await new Response(raw,{headers:{'Content-Type':req.headers['content-type']}}).formData();
  for(const role of parts){
   const file=form.get(role);
   if(!file?.name)continue;
   if(file.size>limit)throw new ApiError('too_large');
   let data=new Uint8Array(await file.arrayBuffer());
   if(/\.zip$/i.test(file.name)){
    const entries=await unzip(data,{maxBytes:limit});
    const names=Object.keys(entries).filter(name=>/\.fbx$/i.test(name));
    if(names.length!==1)throw new ApiError('bad_request');
    data=entries[names[0]];
   }
   // Studio's Blender export already faces forward. MCP raw FBX uses another orientation.
   const orientation=[0,0,0];
   const info=await inspectModel(data,{role,orientation});
   if(!info.triangles)throw new ApiError('bad_request');
   const url=form.get(role+'Url')?.trim();
   const studio=url?studioRecord({url}):undefined;
   meshes.push({role,input:{name:role+'.fbx',data},orientation,normalization:info.normalization,studio});
  }
  if(!meshes.length||meshes.length===2&&Buffer.from(meshes[0].input.data).equals(meshes[1].input.data))throw new ApiError('bad_request');
  return {meshes,stamp:form.get('updatedAt')};
 }catch(e){
  if(e instanceof ApiError)throw e;
  throw new ApiError('bad_request');
 }
}

export async function studioExchange(req,res,{root,folder,id}){
 if(req.method==='GET')return exportViews(folder,res);
 if(req.method!=='POST')throw new ApiError('method_not_allowed');
 const {meshes,stamp}=await readMeshes(req);
 const store=requestStore(root);
 // Commit both files and the step together. A stale dialog cannot replace a newer selection.
 await store.serial(async()=>{
  if(await store.jobFor(id))throw new ApiError('locked');
  await updateCharacter(folder,async(p,files)=>{
   if(!stamp||stamp!==p.savedAt)throw new ApiError('conflict');
   const step=progressOf(p).step;
   if(!['images','candidates'].includes(step)||imageCount(p)!==8)throw new ApiError('bad_stage');
   if(step==='images'&&(meshes.length!==2||marksOf(p).items.length))throw new ApiError('not_ready');
   for(const {role,input,normalization,orientation,studio} of meshes){
    const candidate=await adoptCandidate(p,files,role,input,normalization,{orientation});
    if(studio)candidate.studio=studio;
   }
   if(!hasCandidates(p))throw new ApiError('not_ready');
   p.app={...p.app,step:'candidates'};
  },{root});
 });
 sendJSON(res,200,{step:'candidates',parts:meshes.map(m=>m.role)});
}
