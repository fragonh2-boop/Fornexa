// Static SQL routine history only. This never determines applied database state.
const activePattern=/^supabase\/migrations\/(\d{8}|\d{14})_[^/]+\.sql$/;
const rollbackPattern=/^supabase\/migrations\/rollback\/[^/]+\.sql$/;
const types=new Map(Object.entries({
  uuid:'uuid',text:'text',jsonb:'jsonb',integer:'integer',int:'integer',int4:'integer',
  bigint:'bigint',int8:'bigint',boolean:'boolean',bool:'boolean',
  timestamptz:'timestamptz','timestamp with time zone':'timestamptz',numeric:'numeric',decimal:'numeric',
}));
const name=/^[a-z_][a-z0-9_]*$/i;
function splitArguments(text) {
  let quote=false,depth=0,part='',parts=[];
  for(let i=0;i<text.length;i++){
    const c=text[i];
    if(c==="'"&&quote&&text[i+1]==="'"){part+="''";i++;continue;}
    if(c==="'"){quote=!quote;part+=c;continue;}
    if(!quote){if(c==='(')depth++;else if(c===')'&&--depth<0)return null;
      if(c===','&&depth===0){parts.push(part.trim());part='';continue;}}
    part+=c;
  }
  if(quote||depth)return null;
  if(part.trim()||parts.length)parts.push(part.trim());
  return parts;
}
function argumentType(raw, declaration) {
  const match=raw.match(/^((?:[a-z_][a-z0-9_]*\s+)?(?:timestamp\s+with\s+time\s+zone|[a-z_][a-z0-9_]*))(?:\s+default\s+([\s\S]+))?$/i);
  if(!match||(!declaration&&match[2]))return null;
  const left=match[1].toLowerCase().replace(/\s+/g,' ');
  if(types.has(left))return types.get(left);
  const at=left.indexOf(' ');
  if(at<0||!declaration||!name.test(left.slice(0,at))||['out','inout','variadic','in'].includes(left.slice(0,at)))return null;
  return types.get(left.slice(at+1))??null;
}
function routineHeader(text) {
  const m=text.match(/^\s*(create\s+(?:or\s+replace\s+)?function|alter\s+function|drop\s+function(?:\s+if\s+exists)?)\s+([a-z_][a-z0-9_]*)\.([a-z_][a-z0-9_]*)\s*\(/i);
  if(!m)return null;
  let quote=false,depth=1,end=-1;
  for(let i=m[0].length;i<text.length;i++){
    const c=text[i];
    if(c==="'"&&quote&&text[i+1]==="'"){i++;continue;}
    if(c==="'"){quote=!quote;continue;}
    if(!quote){if(c==='(')depth++;if(c===')'&&--depth===0){end=i;break;}}
  }
  if(end<0)return null;
  const argText=text.slice(m[0].length,end);
  if(/[\\"$\[\]]/.test(argText))return null;
  const args=splitArguments(argText),action=m[1].toLowerCase().replace(/\s+/g,' '),create=action.startsWith('create');
  const signature=args?.map(a=>argumentType(a,create));
  if(!signature||signature.some(t=>!t))return null;
  const tail=text.slice(end+1).trim(),schema=m[2].toLowerCase(),fn=m[3].toLowerCase();
  if(create&&(!/^returns\s+/i.test(tail)||! /\bas\s+(?:\$[a-zA-Z_0-9]*\$|')/i.test(tail)))return null;
  if(action.startsWith('alter')&&!/^(?:owner\s+to\s+[a-z_][a-z0-9_]*|set\s+search_path\s*(?:=|to)\s*[\s\S]+|reset\s+search_path)\s*;?$/i.test(tail))return null;
  if(action.startsWith('drop')&&!/^(?:cascade|restrict)?\s*;?$/i.test(tail))return null;
  return {identity:schema+'.'+fn+'('+signature.join(',')+')',schema,name:fn,signature,kind:create?'definition':action.startsWith('alter')?'modifier':'drop',replace:create&&action.includes('or replace'),trigger:create&&/^returns\s+trigger\b/i.test(tail)};
}
// Lex only top-level statements. No execution or interpretation of PL/pgSQL.
export function scanStatements(source) {
  let line=1,start=0,buf='',state='',tag='',block=0,escape=false;
  const statements=[];
  const append=(c)=>{if(!start&&/\S/.test(c))start=line;if(start)buf+=c;};
  const flush=()=>{if(start&&buf.trim())statements.push({text:buf.trim(),startLine:start});buf='';start=0;};
  for(let i=0;i<source.length;i++){
    const c=source[i],next=source[i+1];
    if(state==='line'){if(c==='\n'){state='';append('\n');line++;}continue;}
    if(state==='block'){
      if(c==='/'&&next==='*'){block++;i++;continue;}
      if(c==='*'&&next==='/'){block--;i++;if(!block)state='';continue;}
      if(c==='\n'){append('\n');line++;}continue;
    }
    if(state==='dollar'){
      if(source.startsWith(tag,i)){append(tag);i+=tag.length-1;state='';continue;}
      append(c);if(c==='\n')line++;continue;
    }
    if(state==='single'||state==='double'){
      append(c);if(c==='\n')line++;
      if(state==='single'&&escape&&c==='\\'&&next!==undefined){append(next);if(next==='\n')line++;i++;continue;}
      const q=state==='single'?"'":'"';
      if(c===q){if(next===q){append(next);i++;}else state='';}
      continue;
    }
    if(c==='-'&&next==='-'){append(' ');i++;state='line';continue;}
    if(c==='/'&&next==='*'){append(' ');i++;state='block';block=1;continue;}
    if(c==="'"){escape=/(?:^|[^a-zA-Z0-9_$])[eE]$/.test(buf);append(c);state='single';continue;}
    if(c==='"'){append(c);state='double';continue;}
    if(c==='$'&&!/[a-zA-Z0-9_$]/.test(source[i-1]??'')){
      const m=/^\$(?:[a-zA-Z_][a-zA-Z0-9_]*)?\$/.exec(source.slice(i));
      if(m){tag=m[0];append(tag);i+=tag.length-1;state='dollar';continue;}
    }
    if(c===';'){flush();continue;}
    append(c);if(c==='\n')line++;
  }
  if(state&&state!=='line')return null;
  flush();return statements;
}

export function buildExplicitRoutineLineage(files) {
  const issues=[],opaque=[],rollback=[],groups=new Map(),ordered=[],seen=new Set();
  for(const file of files) {
    const m=activePattern.exec(file.path),isRollback=rollbackPattern.test(file.path);
    if(!m&&!isRollback){if(/^supabase\/migrations\/[^/]+\.sql$/.test(file.path))issues.push({path:file.path,reason:'unsupported-migration-name'});continue;}
    if(!/^[a-f0-9]{40}$/.test(file.blob??'')||typeof file.code!=='string'){issues.push({path:file.path,rollback:isRollback,reason:'unreadable-migration'});continue;}
    if(isRollback){ordered.push({...file,rollback:true,order:''});continue;}
    const order=m[1].padEnd(14,'0');
    if(seen.has(order))issues.push({path:file.path,reason:'ambiguous-migration-order'});
    seen.add(order);ordered.push({...file,rollback:false,order});
  }
  ordered.sort((a,b)=>a.order.localeCompare(b.order)||a.path.localeCompare(b.path));
  let declarationCount=0;
  for(const f of ordered) {
    const stmts=scanStatements(f.code);
    if(stmts===null){issues.push({path:f.path,rollback:f.rollback,reason:'unterminated-sql-lexical-state'});continue;}
    for(const stmt of stmts) {
      const t=stmt.text.trim(),e={path:f.path,blob:f.blob,line:stmt.startLine};
      if(/^(?:copy\b|set\s+(?:local\s+|session\s+)?standard_conforming_strings\b)/i.test(t)){
        issues.push({...e,rollback:f.rollback,reason:'unsupported-sql-lexical-context'});continue;
      }
      if(/^(?:do\b|execute\b|call\b|drop\s+schema\b|alter\s+schema\b)/i.test(t)){
        opaque.push({...e,rollback:f.rollback,reason:'executable-or-schema-statement-not-interpreted'});continue;
      }
      if(!/^(?:create\s+(?:or\s+replace\s+)?|alter\s+|drop\s+)(?:function|procedure|routine)\b/i.test(t))continue;
      const h=routineHeader(t);
      if(!h){issues.push({...e,rollback:f.rollback,reason:'unsupported-routine-statement'});continue;}
      const item={kind:h.kind,...e,replace:h.kind==='definition'?h.replace:null,trigger:h.kind==='definition'?h.trigger:null};
      if(f.rollback){rollback.push({identity:h.identity,...item});continue;}
      if(h.kind==='definition')declarationCount++;
      let g=groups.get(h.identity);
      if(!g){g={identity:h.identity,schema:h.schema,name:h.name,signature:h.signature,history:[],latestExplicitDefinition:null};groups.set(h.identity,g);}
      g.history.push(item);
      if(h.kind==='definition'){
        if(g.latestExplicitDefinition&&!h.replace)issues.push({...e,reason:'duplicate-definition-without-replace'});
        g.latestExplicitDefinition=item;
      }
      if(h.kind==='drop')g.latestExplicitDefinition=null;
    }
  }
  // An unsupported active statement/order is incompatible with a latest-explicit claim.
  const explicitOrderComparable=!issues.some(x=>!x.rollback);
  const routines=[...groups.values()].sort((a,b)=>a.identity.localeCompare(b.identity)).map(g=>({...g,latestExplicitDefinition:explicitOrderComparable?g.latestExplicitDefinition:null}));
  return {scope:'explicit-top-level-only',databaseState:'not-verified',explicitOrderComparable,activeMigrations:files.filter(f=>/^supabase\/migrations\/[^/]+\.sql$/.test(f.path)).length,readableActiveMigrations:ordered.filter(f=>!f.rollback).length,declarationCount,routines,rollback,opaqueStatements:opaque,issues};
}

export function lineageFromTree(treeMap,readBlob) {
  const files=[];
  for(const [path,obj] of [...treeMap].sort((a,b)=>a[0].localeCompare(b[0]))) {
    if(!/^supabase\/migrations\/(?:rollback\/)?[^/]+\.sql$/.test(path))continue;
    let code=null;
    if(obj?.type==='blob'&&['100644','100755'].includes(obj.mode)&&Number.isSafeInteger(obj.bytes)&&obj.bytes>=0&&obj.bytes<=512*1024&&/^[a-f0-9]{40}$/.test(obj.blobSha??'')){
      try {const value=readBlob(obj.blobSha,path);if(typeof value==='string')code=value;} catch {}
    }
    files.push({path,blob:obj?.blobSha,code});
  }
  return buildExplicitRoutineLineage(files);
}

export function selfTestSqlLineage(assert) {
  const f=(i,code,folder='')=>({path:'supabase/migrations/'+folder+'2026010'+i+'000000_x.sql',blob:String(i).repeat(40),code});
  const decl=(id='public.f',arg='p uuid',replace='or replace ')=>"CREATE "+replace+"FUNCTION "+id+"("+arg+") RETURNS text AS $$ SELECT 'x;'; $$ LANGUAGE sql;";
  const build=buildExplicitRoutineLineage;
  const a=f(1,decl()), b=f(2,decl('public.f','p uuid default null'));
  const c=f(3,decl('private.f','p uuid')+decl('public.f','p text'));
  const rb=f(4,decl('public.f','p uuid default null'),'rollback/');
  const x=build([c,b,rb,a]),pub=x.routines.find(r=>r.identity==='public.f(uuid)');
  assert.equal(x.routines.length,3);
  assert.equal(pub.history.length,2);
  assert.equal(pub.latestExplicitDefinition.blob,b.blob);
  assert.equal(x.rollback[0].blob,rb.blob);
  assert.equal(x.databaseState,'not-verified');
  assert.equal(build([a,f(2,'ALTER FUNCTION public.f(uuid) OWNER TO postgres;')]).routines[0].history.at(-1).kind,'modifier');
  assert.equal(build([a,f(2,'DROP FUNCTION public.f(uuid);')]).routines[0].latestExplicitDefinition,null);
  assert.equal(build([a,f(2,'DROP FUNCTION public.f(uuid);'),f(3,decl())]).routines[0].latestExplicitDefinition.blob,'3'.repeat(40));
  for(const invalid of [
    f(2,'ALTER FUNCTION public.f(uuid) SET SCHEMA private;'),f(2,decl('f')),f(2,decl('public."f"')),
    f(2,decl('public.f','p uuid','')),f(2,decl('public.f','p unknown_type')),{...b,code:null},
    {...b,path:a.path.replace('x.sql','other.sql')},{...b,path:'supabase/migrations/untimed.sql'},f(2,'/* bad'),f(2,'SET standard_conforming_strings=off;'),f(2,'COPY public.data FROM STDIN;'),f(2,decl('public.f','p uuid[]'))
  ]) {
    const bad=build([a,invalid]);
    assert.equal(bad.explicitOrderComparable,false);
    assert.ok(bad.routines.every(r=>r.latestExplicitDefinition===null));
  }
  const opaque=build([a,f(2,"DO $$ BEGIN EXECUTE 'CREATE FUNCTION public.f()'; END $$;")]);
  assert.equal(opaque.opaqueStatements.length,1);
  assert.equal(opaque.declarationCount,1);
  assert.equal(opaque.databaseState,'not-verified');
  assert.equal(build([a,f(2,'/* nested /* inner */ closed */\n'+decl('public.g'))]).routines.length,2);
  assert.equal(scanStatements('SELECT "a;b"; SELECT \'x;\' ;').length,2);
  assert.equal(scanStatements("SELECT 'bad"),null);
  assert.equal(build([f(1,decl('public.f','p integer')),f(2,decl('public.f','p int4'))]).routines.length,1);
  assert.equal(build([a,f(2,decl('public.f','p uuid default coalesce(null,null)'))]).routines.length,1);
  const rec={type:'blob',mode:'100644',bytes:a.code.length,blobSha:a.blob};
  assert.equal(lineageFromTree(new Map([[a.path,rec]]),()=>a.code).declarationCount,1);
  for(const invalid of [{...rec,mode:'120000'},{...rec,bytes:600000},{...rec,blobSha:'fake'}]){
    const result=lineageFromTree(new Map([[a.path,invalid]]),()=>{throw Error('must not read');});
    assert.equal(result.explicitOrderComparable,false);
    assert.equal(result.declarationCount,0);
  }
  assert.equal(lineageFromTree(new Map([[a.path,rec]]),()=>{throw Error('missing blob');}).explicitOrderComparable,false);
}
