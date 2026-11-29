/** Static server-rendered React document for the isolated signed CI route only.
 * No client component, no hydration script, no HTML injection, no fallback fixture.
 */
// TUR46: Node-only renderer, never imported into the App Router module graph.
import {renderToStaticMarkup} from "react-dom/server";
import type {View} from "./tpw-interactive-view";
import {PreviewNewsCard,PreviewPhoneIdentity,PreviewSpecs,PreviewHeroArt,knownDifference} from "./tur84-presentation";
const contains=(text:string,needle:string,lang:"tr"|"en")=>text.normalize("NFC").toLocaleLowerCase(lang).includes(needle.normalize("NFC").toLocaleLowerCase(lang));
const fields=["screen","chip","ram","storage","battery","weight","network"] as const;
type Locale="tr"|"en";
type Text={title:string;summary:string;body:string};
type Dto={schemaVersion:"1.0";mode:"LOCAL_SYNTHETIC_SIGNED";publication:"HARD_NO_GO";dragonPoint:"DISABLED";generation:number;categoryFiltering:false;stories:{category:null;tr:Text;en:Text}[];phones:{variantId:string;label:string;specifications:Record<typeof fields[number],string|null>}[]};

const strings={
 tr:{notice:"İMZALI SENTETİK D1 · CANLI YAYIN KAPALI",hero:"Teknolojiyi keşfet. Bilinçli karşılaştır.",intro:"Her istekte doğrulanan yerel sentetik haberler ve teknik cihaz verileri.",news:"Haberler",phones:"Telefon atlası",compare:"Karşılaştırma",category:"İmzalı şemada kategori yok; sınıflandırma yapılmadı.",unknown:"Bilinmiyor",known:"bilinen teknik alan",details:"Devamını oku",theme:"Açık tema",menu:"Menü",gen:"Doğrulanan nesil",lock:"Puanlar kullanılamıyor",coverage:"Teknik veri kapsamı performans puanı değildir.",foot:"Yalnız yerel CI · gerçek yayın, fiyat ve medya yok.",names:["Ekran","İşlemci","RAM","Depolama","Batarya","Ağırlık","Ağ bağlantısı"]},
 en:{notice:"SIGNED SYNTHETIC D1 · LIVE PUBLICATION CLOSED",hero:"Explore technology. Compare with confidence.",intro:"Local synthetic news and device specifications verified on every request.",news:"News",phones:"Phone atlas",compare:"Comparison",category:"No category in the signed schema; no classification inferred.",unknown:"Unknown",known:"known specification fields",details:"Read more",theme:"Light theme",menu:"Menu",gen:"Verified generation",lock:"Scores unavailable",coverage:"Specification coverage is not a performance score.",foot:"Local CI only · no live publication, prices or media.",names:["Display","Processor","RAM","Storage","Battery","Weight","Network"]}
} as const;

const extra={tr:{skip:"İçeriğe geç",desks:"Keşfet",signed:"İMZALI · SENTETİK",diff:"Farklı bilinen özellik",metrics:"Ölçüt",categories:"Kategori",maximum:"Metodoloji üst sınırı",note:"Gerçek ölçümler ve metodoloji onayı olmadan cihaz puanlanmaz."},en:{skip:"Skip to content",desks:"Explore",signed:"SIGNED · SYNTHETIC",diff:"Known difference",metrics:"Metrics",categories:"Categories",maximum:"Methodology maximum",note:"No device is scored without real measurements and methodology approval."}} as const;
const ux={tr:{search:"Ara ve karşılaştır",news:"Haber ara",phone:"Telefon ara",left:"Birinci cihaz",right:"İkinci cihaz",choose:"İki cihaz seçin",diff:"Yalnız bilinen farklar",apply:"Uygula",clear:"Temizle",empty:"Sonuç bulunamadı.",count:"sonuç",noDiff:"Bilinen farklı özellik yok.",invalid:"Geçersiz cihaz seçimi."},en:{search:"Search and compare",news:"Search news",phone:"Search phones",left:"First device",right:"Second device",choose:"Choose two devices",diff:"Known differences only",apply:"Apply",clear:"Reset",empty:"No results.",count:"results",noDiff:"No known differences.",invalid:"Invalid device selection."}} as const;
function SignedDocument({d,lang,v}:{d:Dto;lang:Locale;v:View}){
 const u=ux[lang],stories=d.stories.filter(s=>[s[lang].title,s[lang].summary,s[lang].body].some(x=>contains(x,v.news,lang)));
 const phones=d.phones.filter(p=>contains(p.label,v.phone,lang));
 const selected=v.left?[d.phones.find(p=>p.variantId===v.left),d.phones.find(p=>p.variantId===v.right)].filter((p):p is Dto["phones"][number]=>Boolean(p)):d.phones.slice(0,2);
 const compare=selected.length===2&&selected[0].variantId!==selected[1].variantId?selected:[];
 const difference=(k:typeof fields[number])=>compare.length===2&&knownDifference(compare[0].specifications[k],compare[1].specifications[k]);
 const rows=fields.filter(k=>!v.diff||difference(k));
 const query=new URLSearchParams({news:v.news,phone:v.phone,left:v.left,right:v.right,diff:v.diff?"1":"0"}).toString();
 const t=strings[lang],x=extra[lang],known=(p:Dto["phones"][number])=>fields.filter(k=>p.specifications[k]!==null).length;
 const nav=[["news",t.news],["phones",t.phones],["compare",t.compare],["dp","Dragon Point"]] as const;
 const links=()=>nav.map(([id,label])=><a key={id} href={"#"+id}>{label}</a>);
 return <html lang={lang}><head><meta charSet="utf-8"/><meta name="viewport" content="width=device-width, initial-scale=1"/><meta name="robots" content="noindex,nofollow,noarchive"/><title>TOPWHIZ | Signed synthetic CI</title><link rel="stylesheet" href="/tpw-ci-interactive/css"/></head><body>
 <div className="tpw37" data-renderer="react-static-ssr" data-interactive="server-get" data-presentation="tur84" data-generation={d.generation} data-category-filtering="false">
 <a className="skip" href="#main">{x.skip}</a><div className="notice">{t.notice} · HARD NO-GO</div>
 <header><div className="wrap nav"><a className="brand" href="#main" aria-label="TOPWHIZ"><span>TOP</span><b>WH</b><i>IZ</i></a><nav className="desktop" aria-label={t.menu}>{links()}</nav><details className="mobile"><summary>{t.menu}</summary><nav aria-label={t.menu}>{links()}</nav></details><div className="tools"><label><input type="checkbox" id="theme"/> {t.theme}</label><a href={"/tpw-ci-interactive/tr?"+query} hrefLang="tr" aria-current={lang==="tr"?"page":undefined}>TR</a><a href={"/tpw-ci-interactive/en?"+query} hrefLang="en" aria-current={lang==="en"?"page":undefined}>EN</a></div></div></header>
 <main className="wrap" id="main"><section className="hero"><div><p className="kicker">{t.gen} {d.generation}</p><h1>{t.hero}</h1><p>{t.intro}</p><a className="action" href="#compare">{t.compare}</a></div><aside className="explore"><PreviewHeroArt variant="signed"/><p className="kicker">{x.desks}</p>{links()}</aside></section>
 <section id="controls"><h2>{u.search}</h2><form method="get" action={"/tpw-ci-interactive/"+lang} className="get-controls">
 <label htmlFor="q-news">{u.news}</label><input id="q-news" name="news" type="search" maxLength={80} defaultValue={v.news}/>
 <label htmlFor="q-phone">{u.phone}</label><input id="q-phone" name="phone" type="search" maxLength={80} defaultValue={v.phone}/>
 <label htmlFor="pick-left">{u.left}</label><select id="pick-left" name="left" required defaultValue={compare[0]?.variantId??""}><option value="" disabled>{u.choose}</option>{d.phones.map(p=><option key={p.variantId} value={p.variantId}>{p.label}</option>)}</select>
 <label htmlFor="pick-right">{u.right}</label><select id="pick-right" name="right" required defaultValue={compare[1]?.variantId??""}><option value="" disabled>{u.choose}</option>{d.phones.map(p=><option key={p.variantId} value={p.variantId}>{p.label}</option>)}</select>
 <label className="diff-control"><input type="checkbox" name="diff" value="1" defaultChecked={v.diff}/> {u.diff}</label>
 <button type="submit">{u.apply}</button><a href={"/tpw-ci-interactive/"+lang}>{u.clear}</a></form></section>
 <section id="news"><h2>{t.news}</h2><p className="category-note">{t.category}</p><p id="news-count" role="status">{stories.length} {u.count}</p>{stories.length===0&&<p>{u.empty}</p>}<div className="cards">{stories.map((s,i)=><PreviewNewsCard key={i} variant="signed" icon="▥" tag={x.signed} title={s[lang].title} summary={s[lang].summary} body={s[lang].body} read={t.details}/>)}</div></section>
 <section id="phones"><h2>{t.phones}</h2><p id="phone-count" role="status">{phones.length} {u.count}</p>{phones.length===0&&<p>{u.empty}</p>}<div className="cards">{phones.map(p=><article key={p.variantId} data-variant={p.variantId}><PreviewPhoneIdentity variant="signed" label={p.label} tag={x.signed}/><PreviewSpecs variant="signed" rows={fields.map((k,i)=>({field:k,label:t.names[i],value:p.specifications[k]}))} unknown={t.unknown}/><div className="coverage"><p>{known(p)} / 7 {t.known}</p><meter min={0} max={7} value={known(p)} aria-label={known(p)+" / 7 "+t.known}/></div><a className="card-link" href="#compare">{t.compare}</a></article>)}</div></section>
 <section id="compare"><h2>{t.compare}</h2><p>{t.coverage}</p><p className="legend">{x.diff}</p>{compare.length===2?<div className="table-scroll" role="region" aria-label={t.compare} tabIndex={0}><table><thead><tr><th scope="col">{t.compare}</th>{compare.map(p=><th key={p.variantId} scope="col">{p.label}</th>)}</tr></thead><tbody>{rows.map(k=>{const diff=difference(k);return <tr key={k} data-known-difference={String(diff)}><th scope="row">{t.names[fields.indexOf(k)]}</th>{compare.map(p=><td key={p.variantId} data-unknown={String(p.specifications[k]===null)}>{p.specifications[k]??t.unknown}</td>)}</tr>})}</tbody></table>{rows.length===0&&<p>{u.noDiff}</p>}</div>:<p>{u.invalid}</p>}</section>
 <section id="dp"><h2>Dragon Point</h2><div className="dp"><strong aria-hidden="true">DP —</strong><div className="dp-copy"><p data-dp-state="DISABLED">{t.lock}</p><div className="method">{[[8,x.categories],[37,x.metrics],[1000,x.maximum]].map(([n,label])=><div key={label}><b>{n}</b><span>{label}</span></div>)}</div><p>{x.note}</p></div></div></section>
 </main><footer className="wrap">{t.foot}</footer></div></body></html>;
}
export function renderInteractiveDocument(d:Dto,lang:Locale,v:View):string{
 const html=renderToStaticMarkup(<SignedDocument d={d} lang={lang} v={v}/>);
 return /^<!doctype html>/i.test(html)?html:"<!doctype html>"+html;
}
