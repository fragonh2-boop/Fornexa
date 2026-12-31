// Standalone pure SQL witness extractor; callerProof MUST be produced by native ACE binder/factory logic.
// It is not a general PL/pgSQL parser or proof of execution. Raw direct column comparisons remain unchanged.
const ident='[a-z_][a-z0-9_]*';
const re=(s,flags='i')=>new RegExp(s,flags);
function mask(source){
 let out='',i=0;
 while(i<source.length){
   const start=i,ch=source[i],next=source[i+1];
   if(ch==='"'||ch==='\\')throw new Error('quoted-identifiers-or-escapes-not-supported');
   if(ch==='-'&&next==='-'){i+=2;while(i<source.length&&source[i]!=='\n')i++;}
   else if(ch==='/'&&next==='*'){i+=2;let nesting=1;while(i<source.length&&nesting){if(source.slice(i,i+2)==='/*'){nesting++;i+=2}else if(source.slice(i,i+2)==='*/'){nesting--;i+=2}else i++;}if(nesting)throw new Error('unclosed-comment');}
   else if(ch==="'"){i++;let closed=false;while(i<source.length){if(source[i]==='\\')throw new Error('escaped-string-not-supported');if(source[i]==="'"&&source[i+1]==="'"){i+=2;continue}if(source[i]==="'"){i++;closed=true;break}i++}if(!closed)throw new Error('unclosed-string');}
   else{out+=ch;i++;continue}
   out+=source.slice(start,i).replace(/[^\n]/g,' ');
 }
 return out;
}
const line=(s,i)=>1+s.slice(0,i).split('\n').length-1;
function witnesses({callerProof,migrations,sqlLineageComparable}){
 const unresolved=reason=>({status:'unresolved',reason,observations:[],coverageComplete:false});
 try{
  if(sqlLineageComparable!==true||!Array.isArray(migrations)||migrations.length===0)return unresolved('migration-order-unavailable');
  const c=callerProof;
  if(!c||c.kind!=='literal-direct-factory'||c.clientKind!=='admin'||c.factoryPath!=='lib/supabase-admin.ts'||!re('^'+ident+'$').test(c.rpc)||!Array.isArray(c.namedKeys)||new Set(c.namedKeys).size!==c.namedKeys.length||!c.namedKeys.every(x=>re('^'+ident+'$').test(x)))return unresolved('unproven-caller');
  const matches=migrations.filter(m=>re('\\b'+c.rpc+'\\b').test(m.source));
  if(matches.length!==1)return unresolved('ambiguous-or-absent-function-history');
  const m=matches[0];
  const header=re('(?:^|;)\\s*(?:--[^\\n]*\\n\\s*)*create\\s+(?:or\\s+replace\\s+)?function\\s+public\\.'+c.rpc+'\\s*\\(([^)]*)\\)\\s*returns\\s+([\\s\\S]*?)\\s+language\\s+plpgsql\\s+security\\s+invoker\\s+set\\s+search_path\\s*=\\s*\'\'\\s+as\\s+\\$\\$','ig');
  const hs=[...m.source.matchAll(header)];if(hs.length!==1)return unresolved('unsupported-unique-qualified-signature');
  const h=hs[0];if(!/^\s*begin\s*;\s*$/i.test(mask(m.source.slice(0,h.index+1))))return unresolved('unsupported-prefix');
  if(!/^(?:jsonb|table\s*\(\s*[a-z_][a-z0-9_]*\s+(?:uuid|text|jsonb|integer|boolean|timestamptz)(?:\s*,\s*[a-z_][a-z0-9_]*\s+(?:uuid|text|jsonb|integer|boolean|timestamptz))*\s*\))$/i.test(h[2].trim()))return unresolved('unsupported-return-signature');
  const args=h[1].split(',').map(x=>x.trim().split(/\s+/));
  if(args.some(a=>a.length!==2||!re('^'+ident+'$').test(a[0])||!['uuid','text','jsonb','integer','boolean','timestamptz'].includes(a[1]))||new Set(args.map(a=>a[0])).size!==args.length||
    JSON.stringify([...c.namedKeys].sort())!==JSON.stringify(args.map(a=>a[0]).sort()))return unresolved('unknown-or-ambiguous-arguments');
  const start=h.index+h[0].length,end=m.source.indexOf('$$;',start);
  if(end<0||m.source.slice(start,end).includes('$$'))return unresolved('unsupported-body-envelope');
  const sig=args.map(x=>x[1]).join(',');
  const tail=m.source.slice(end+3).replace(/\s+/g,' ');
  if(!tail.includes('revoke all on function public.'+c.rpc+'('+sig+')')||!tail.includes('from public, anon, authenticated')||!tail.includes('grant execute on function public.'+c.rpc+'('+sig+')')||!tail.includes('to service_role'))return unresolved('privilege-not-proven');
  // Tail is restricted to exact revoke/grant, optional comment and commit; no overload/alter/drop.
  const allowedTail=re('^\\s*revoke all on function public\\.'+c.rpc+'\\('+sig+'\\) from public, anon, authenticated; grant execute on function public\\.'+c.rpc+'\\('+sig+'\\) to service_role;(?: comment on function public\\.'+c.rpc+'\\('+sig+'\\) is \'[^\']*\';)? commit;?\\s*$');
  if(!allowedTail.test(tail))return unresolved('unexpected-signature-history');
  const body=m.source.slice(start,end),sql=mask(body);
  if(/\b(execute|perform\s+set_config|create|alter|drop|truncate)\b/i.test(sql))return unresolved('dynamic-or-unsupported-body');
  const observations=[],q=(table,col,operation,index,extra={})=>observations.push({tableIdentity:table,column:col,operation,evidence:{path:m.path,blob:m.blob,line:line(m.source,start+index)},...extra});
  // Strict explicit INSERT lists, not JSON keys or record expansion.
  const insert=re('(?:^|;|\\bbegin\\b|\\bthen\\b|\\belse\\b)\\s*insert\\s+into\\s+(public\\.'+ident+')\\s*\\(([^()]*)\\)\\s*(?:values|select)\\b','ig');
  for(const x of sql.matchAll(insert)){
    const cs=x[2].split(',').map(a=>a.trim());if(!cs.length||!cs.every(a=>re('^'+ident+'$').test(a))||new Set(cs).size!==cs.length)continue;
    const cols=x.index+x[0].indexOf(x[2]);
    let offset=0;
    for(const raw of x[2].split(',')){const col=raw.trim();q(x[1],col,'insert-target',cols+offset+raw.indexOf(col));offset+=raw.length+1;}
  }
  // Restrict WHERE to conjunction of unqualified column = named parameters.
  const upd=re('(?:^|;|\\bbegin\\b|\\bthen\\b|\\belse\\b)\\s*update\\s+(public\\.'+ident+')\\s+set\\s+([^;]+?)\\s+where\\s+([^;]+?)(?=\\s+returning\\b|;)','ig');
  for(const x of sql.matchAll(upd)){
    const groups=x[3].trim().split(/\s+and\s+/i).map(a=>re('^('+ident+')\\s*=\\s*('+ident+')$').exec(a.trim()));
    if(!groups.length||groups.some(g=>!g||!args.some(a=>a[0]===g[2])))continue;
    for(const g of groups)q(x[1],g[1],'update-where-eq',x.index+x[0].lastIndexOf(x[3])+x[3].indexOf(g[0]),{parameter:g[2]});
  }
  // RETURNING names are syntactic targets only. No variable forwarding/data-flow credit.
  const ret=re('insert\\s+into\\s+(public\\.'+ident+')[^;]+?\\breturning\\s+([^;]+?)\\s+into\\s+([^;]+);','ig');
  for(const x of sql.matchAll(ret)){
    const t=x[1].split('.')[1],cols=x[2].split(',').map(a=>re('^'+t+'\\.('+ident+')$').exec(a.trim())),vars=x[3].split(',').map(a=>a.trim());
    if(cols.some(a=>!a)||vars.length!==cols.length||new Set(vars).size!==vars.length||vars.some(v=>!re('^'+ident+'$').test(v)))continue;
    let offset=0;const anchor=x.index+x[0].indexOf(x[2]);
    for(const [i,raw] of x[2].split(',').entries()){q(x[1],cols[i][1],'returning-target',anchor+offset+raw.indexOf(cols[i][0]));offset+=raw.length+1;}
  }
  // Bound aggregate alias, no JOIN or other ambiguous sources.
  const ord=re('select\\s+jsonb_agg\\(to_jsonb\\(('+ident+')\\)\\s+order by\\s+\\1\\.('+ident+')\\)\\s+into\\s+'+ident+'\\s+from\\s+(public\\.'+ident+')\\s+\\1\\s+where\\s+[^;]+;','ig');
  for(const x of sql.matchAll(ord))if(!/\b(join|union|select|from)\b/i.test(x[0].slice(x[0].indexOf('where')+5)))q(x[3],x[2],'aggregate-order',x.index+x[0].indexOf('order by'));
  return {status:'syntactic-observations',scope:'static-rpc-sql-witness-only',coverageComplete:false,databaseState:'not-verified',caller:c,definition:{path:m.path,blob:m.blob,signature:'public.'+c.rpc+'('+sig+')',line:line(m.source,h.index+h[0].search(/\bcreate\s+(?:or\s+replace\s+)?function\b/i))},observations};
 }catch(e){return unresolved('unsupported-sql:'+e.message)}
}
// All readable active migration and bootstrap sources are required; bootstrap is ambiguity-only.
export function buildRpcSqlWitnessLedger({treeMap,readBlob,sqlLineage,analyses,factoryEvidenceByKind}){
 const unresolved=[],links=[],calls=[];
 const candidates=[...treeMap].filter(([p])=>/^supabase\/(?:migrations|bootstrap(?:\/git-only-sql)?)\/[^/]+\.sql$/i.test(p)).sort(([a],[b])=>a.localeCompare(b));
 const active=candidates.filter(([p])=>p.startsWith('supabase/migrations/'));
 const versions=active.map(([p])=>/^supabase\/migrations\/(\d{8}|\d{14})_[^/]+\.sql$/.exec(p)?.[1]?.padEnd(14,"0"));
 let comparable=sqlLineage?.explicitOrderComparable===true&&versions.every(Boolean)&&new Set(versions).size===versions.length;
 const migrations=[];
 if(comparable){
  for(const [path,obj] of candidates){
   if(obj?.type!=='blob'||!['100644','100755'].includes(obj.mode)||!Number.isSafeInteger(obj.bytes)||obj.bytes<0||obj.bytes>512*1024||! /^[a-f0-9]{40}$/.test(obj.blobSha??'')){comparable=false;break}
   try{const source=readBlob(obj.blobSha,path);if(typeof source!=='string'){comparable=false;break}migrations.push({path,blob:obj.blobSha,source})}catch{comparable=false;break}
  }
 }
 for(const [path,facts] of analyses){
  for(const fact of facts.rpcSqlCallerFacts??[]){
   const caller={path,blob:facts.blob,...fact};
   calls.push(caller);
   const factory=factoryEvidenceByKind?.admin;
   if(!factory||factory.path!==fact.factoryPath||! /^[a-f0-9]{40}$/.test(facts.blob??'')){unresolved.push({caller,reason:'unproven-factory'});continue;}
   const scoped={...caller,kind:'literal-direct-factory',factoryEvidence:factory};
   if(migrations.some(m=>m.path.startsWith('supabase/bootstrap/')&&re('\\b'+fact.rpc+'\\b').test(m.source))){unresolved.push({caller,reason:'bootstrap-function-history'});continue}
   const result=witnesses({callerProof:scoped,migrations:migrations.filter(m=>m.path.startsWith('supabase/migrations/')),sqlLineageComparable:comparable});
   if(result.status!=='syntactic-observations'){unresolved.push({caller,reason:result.reason});continue;}
   const ddl=sqlLineage?.columnLineage;
   for(const observation of result.observations){
    const sameName=sqlLineage?.foreignKeyLineage?.tableDeclarations?.filter(t=>t.name===observation.tableIdentity.split('.')[1])??[];
    const cols=ddl?.columns?.filter(c=>c.tableIdentity===observation.tableIdentity&&c.column===observation.column)??[];
    const col=cols[0],proven=ddl?.explicitOrderComparable===true&&sameName.length===1&&sameName[0].schema==='public'&&cols.length===1&&col.latestExplicitDeclaration&&col.shapeEvidence;
    links.push({caller:scoped,definition:result.definition,...observation,status:proven?'unique-static-ddl-shape':'unresolved-ddl-shape',...(proven?{ddlDefinition:col.latestExplicitDeclaration,shapeEvidence:col.shapeEvidence}:{})});
   }
  }
 }
 return {scope:'explicit-rpc-sql-witnesses-only',coverageComplete:false,databaseState:'not-verified',migrationOrderComparable:comparable,callerCount:calls.length,unresolvedCallerCount:unresolved.length,witnessCount:links.length,linkedShapeCount:links.filter(r=>r.status==='unique-static-ddl-shape').length,unresolved,links};
}
export {witnesses};
