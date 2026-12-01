/** Server-side read boundary for a future Next.js adapter. No transport or public route. */
import {loadUnifiedView} from './local-unified-read.mjs';
const fields=Object.freeze(['screen','chip','ram','storage','battery','weight','network']);
const HASH=/^[a-f0-9]{64}$/;
const str=(s,max)=>typeof s==='string'&&s.length>0&&s.length<=max;
const triple=a=>Array.isArray(a)&&a.length===3&&a.every(s=>str(s,60000));
const keys=(v,k)=>!!v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).sort().join('|')===[...k].sort().join('|');
const time=v=>typeof v==='string'&&v.length<=40&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/.test(v)&&Number.isFinite(Date.parse(v));
const sourceUrl=v=>{if(!str(v,1800))return false;try{const u=new URL(v);return u.protocol==='https:'&&!u.username&&!u.password&&!u.hash&&/^(?:[a-z0-9-]+\.)*example\.(?:org|net|com)$/.test(u.hostname)}catch{return false}};
function validMetadata(v){return keys(v,['publishedAt','sourceDigest','sources'])&&time(v.publishedAt)&&typeof v.sourceDigest==='string'&&HASH.test(v.sourceDigest)&&Array.isArray(v.sources)&&v.sources.length>=2&&v.sources.length<=6&&v.sources.some(s=>s?.type==='PRIMARY')&&v.sources.some(s=>s?.type==='INDEPENDENT')&&v.sources.every(s=>keys(s,['publisher','url','type','rights','checkedAt'])&&str(s.publisher,100)&&s.publisher.trim().length>=2&&sourceUrl(s.url)&&['PRIMARY','INDEPENDENT'].includes(s.type)&&s.rights==='LINK_ONLY'&&time(s.checkedAt))}
export async function readTpwNextDto(env,nowFn=Date.now,version='1.0'){
 if(version!=='1.0'&&version!=='1.1'&&version!=='1.2')throw Error('NEXT_DTO_VERSION');
 // Never accept a caller-supplied DTO, browser JSON, cached snapshot or fixture fallback.
 // loadUnifiedView verifies both signed projections and fences ordinary concurrent writers.
 const {news,devices}=await loadUnifiedView(env,nowFn,{includeNewsIdentity:version!=='1.0',includeNewsMetadata:version==='1.2'});
 if(news.status!=='LOCAL_SYNTHETIC_NEWS'||devices.status!=='LOCAL_SYNTHETIC_DEVICES'||!Number.isSafeInteger(news.generation)||news.generation<1||
 !Array.isArray(news.stories)||!news.stories.length||news.stories.length>30||!Array.isArray(devices.phones)||!devices.phones.length||devices.phones.length>30)throw Error('NEXT_DTO_SHAPE');
 const articleIds=new Set();
 const stories=news.stories.map(s=>{
  if(!triple(s.tr)||!triple(s.en))throw Error('NEXT_DTO_TRANSLATION');
  if(version!=='1.0'){if(typeof s.articleId!=='string'||!/^news_[a-z0-9][a-z0-9_-]{5,90}$/.test(s.articleId)||articleIds.has(s.articleId)||typeof s.documentSha256!=='string'||!HASH.test(s.documentSha256))throw Error('NEXT_DTO_ARTICLE_ID');articleIds.add(s.articleId)}
  if(version==='1.2'&&!validMetadata(s.metadata))throw Error('NEXT_DTO_METADATA');
  return {category:null,tr:{title:s.tr[0],summary:s.tr[1],body:s.tr[2]},en:{title:s.en[0],summary:s.en[1],body:s.en[2]},...(version!=='1.0'?{articleId:s.articleId,documentSha256:s.documentSha256}:{}),...(version==='1.2'?{metadata:s.metadata}:{})};
 });
 const ids=new Set();
 const phones=devices.phones.map(p=>{
  if(!HASH.test(p.id)||ids.has(p.id)||!str(p.name,1024)||!Array.isArray(p.spec)||p.spec.length!==fields.length||p.spec.some(v=>v!==null&&!str(v,1024)))throw Error('NEXT_DTO_VARIANT');
  ids.add(p.id);
  // name is the verified combined label; no heuristic splitting of brand/model/SKU/region.
  return {variantId:p.id,label:p.name,specifications:Object.fromEntries(fields.map((k,i)=>[k,p.spec[i]]))};
 });
 return {schemaVersion:version,mode:'LOCAL_SYNTHETIC_SIGNED',publication:'HARD_NO_GO',dragonPoint:'DISABLED',generation:news.generation,categoryFiltering:false,stories,phones};
}
