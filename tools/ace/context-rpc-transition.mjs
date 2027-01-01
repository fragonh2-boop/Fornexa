/** Narrow witness for retired direct eq chains. Its inputs are already native-AST
 * validated direct-factory ledger rows. Accept only simple literal chains;
 * ambiguous/multiline expressions, comments, aliases, or complex args withheld.
 */
export function priorEqChain(source,row){
 if(typeof source!=='string'||row?.operation!=='eq'||row?.origin!=='direct-factory'||
    !/^[a-z_][a-z0-9_]*$/.test(row.table||'')||!/^[a-z_][a-z0-9_]*$/.test(row.column||'')||
    !Number.isSafeInteger(row.fromLine)||!Number.isSafeInteger(row.line)||row.fromLine<1||row.line<row.fromLine||row.line-row.fromLine>12)return null;
 const lines=source.split('\n'),end=row.line;
 if(end>lines.length)return null;
 const snippet=lines.slice(row.fromLine-1,end).join('\n');
 const froms=[...snippet.matchAll(/\.from\s*\(/g)];
 if(froms.length!==1||snippet.slice(0,froms[0].index).includes('\n'))return null;
 const chain=snippet.slice(froms[0].index);
 const start=/^\.from\s*\(\s*(["'])([a-z_][a-z0-9_]*)\1\s*\)\s*\.(?:(update)\s*\(\s*[A-Za-z_$][\w$]*\s*\)|(delete)\s*\(\s*\))/.exec(chain);
 if(!start||start[2]!==row.table)return null;
 const rest=chain.slice(start[0].length),eq=/\s*\.eq\s*\(\s*(["'])([a-z_][a-z0-9_]*)\1\s*,\s*[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*\s*\)/gy;
 let i=0,match,targets=[];
 while(true){eq.lastIndex=i;match=eq.exec(rest);if(!match)break;const startAt=start[0].length+i+match[0].indexOf('.eq');
 if(match[2]===row.column)targets.push(row.fromLine+chain.slice(0,startAt).split('\n').length-1);i=eq.lastIndex;}
 if(!/^\s*;?\s*$/.test(rest.slice(i))||targets.length!==1||targets[0]!==row.line)return null;
 return start[3]?'update':'delete';
}


/** Diagnostic comparator, requires validated native column ledgers and exact source alignments.
 * Never modifies raw comparison. No runtime or equivalence claim.
 */
export function compareOwnerScopedTransitions({columnComparison, baseRead,headRead,baseRpc,headRpc,getAlignment,verifyPoint,classifyPriorEq}) {
 const counts={}, rows=[], add=(r,status,extra={})=>rows.push({path:r.path,table:r.table,column:r.column,operation:r.operation,raw:r.lostReferences,status,...extra});
 const valid=l=>l&&l.scope==='explicit-rpc-sql-witnesses-only'&&l.coverageComplete===false&&l.databaseState==='not-verified'&&l.migrationOrderComparable===true&&Array.isArray(l.links)&&l.witnessCount===l.links.length&&Array.isArray(l.unresolved)&&l.unresolvedCallerCount===l.unresolved.length&&l.linkedShapeCount===l.links.filter(x=>x.status==='unique-static-ddl-shape').length;
 const key=(r,c)=>JSON.stringify([r.path,r.blob,r.line,r.fromLine,r.table,r.operation,r.clientKind,r.origin,r.tupleEvidence?.tupleIndex??null,c]);
 const group=r=>JSON.stringify([r.path,r.table,r.column,r.operation,r.clientKind,r.origin]);
 const mapOf=read=>{const out=new Map();for(const o of read.observations)if(o.status==='literal-columns')for(const c of o.columns){const k=key(o,c);if(!out.has(k))out.set(k,[]);out.get(k).push(o)}return out};
 const samePoint=(a,b)=>a&&b&&a.path===b.path&&a.blob===b.blob&&a.line===b.line&&a.origin===b.origin;
 const factoryEqual=(a,b)=>a&&b&&a.path===b.path&&a.blob===b.blob&&a.importLine===b.importLine&&a.returnLine===b.returnLine;
 const fail=reason=>({status:'incomparable',reason,coverageComplete:false,databaseState:'not-verified',rawLostReferences:columnComparison?.contracts?.reduce((n,r)=>n+(r.lostReferences||0),0)??null,counts:{},rows:[]});
 if(columnComparison?.status!=='comparable'||!baseRead||!headRead||baseRead.invalid||headRead.invalid||!valid(baseRpc)||!valid(headRpc))return fail('invalid-or-unavailable-native-ledgers');
 const bm=mapOf(baseRead),hm=mapOf(headRead),af=new Map(),opmap={insert:'insert-target',eq:'update-where-eq',select:'returning-target',order:'aggregate-order'};
 const scope=(r,m)=>{const a=m.get(key(r,r.column));return a?.length===1&&typeof a[0].owner==='string'&&a[0].owner?a[0].owner:null};
 for(const r of columnComparison.contracts){
  if(!r.lostReferences)continue;
  try {
   if(r.origin!=='direct-factory'||r.clientKind!=='admin'||r.lostReferences!==1){add(r,'unresolved-unsupported-group');continue}
   const bs=baseRead.links.filter(x=>group(x)===group(r)),hs=headRead.links.filter(x=>group(x)===group(r));
   if(bs.length-hs.length!==r.lostReferences||bs.length!==r.baseEvidence.length||hs.length!==r.headEvidence.length||
      !factoryEqual(baseRead.factoryEvidenceByKind?.admin,headRead.factoryEvidenceByKind?.admin)){add(r,'unresolved-ledger-or-factory');continue}
   if(!af.has(r.path))af.set(r.path,getAlignment(r.path));
   const a=af.get(r.path);
   const retained=[...hs],removed=[];
   let invalid=!a||!a.map||!a.removed;
   if(!invalid)for(const b of bs){
    const owner=scope(b,bm);
    if(!owner||b.blob!==a.baseBlob||!verifyPoint('base',b)||!b.shapeEvidence||!b.definition){invalid=true;break}
    if(a.removed.has(b.line)&&!a.map.has(b.line)){removed.push({b,owner});continue}
    const line=a.map.get(b.line),from=a.map.get(b.fromLine);
    const matches=retained.map((h,i)=>({h,i})).filter(({h})=>h.blob===a.headBlob&&h.line===line&&h.fromLine===from&&scope(h,hm)===owner&&h.shapeEvidence?.signature===b.shapeEvidence.signature&&samePoint(h.definition,b.definition)&&verifyPoint('head',h));
    if(matches.length!==1){invalid=true;break}
    retained.splice(matches[0].i,1);
   }
   if(invalid||retained.length||removed.length!==1){add(r,'unresolved-lineage');continue}
   const {b,owner}=removed[0],op=opmap[r.operation],oldKey=JSON.stringify([key(b,b.column),owner]);
   if(!op){add(r,'unmapped-no-counterpart',{oldKey,owner,removedLine:b.line});continue}
   // An eq witness alone does not distinguish an UPDATE predicate from a read/delete.
   // Preserve the raw loss and withhold a counterpart unless the old chain is a direct UPDATE.
   if(r.operation==='eq'){
    const prior=classifyPriorEq?.(b)??null;
    if(prior!=='update'){add(r,prior==='delete'?'unmapped-no-counterpart':'unresolved-prior-operation-chain',{oldKey,owner,removedLine:b.line,priorOperation:prior});continue;}
   }
   // A counterpart must be a NEW bound caller, not simply a pre-existing query or routine.
   const candidates=headRpc.links.filter(x=>x.status==='unique-static-ddl-shape'&&x.tableIdentity===b.tableIdentity&&x.column===b.column&&x.operation===op&&x.shapeEvidence?.signature===b.shapeEvidence.signature&&samePoint(x.ddlDefinition,b.definition)&&
     x.caller?.kind==='literal-direct-factory'&&x.caller?.clientKind==='admin'&&x.caller?.owner===owner&&x.caller?.path===r.path&&x.caller?.blob===a.headBlob&&factoryEqual(x.caller.factoryEvidence,headRead.factoryEvidenceByKind.admin)&&
     x.definition?.path===x.evidence?.path&&x.definition?.blob===x.evidence?.blob&&verifyPoint('head',x.caller)&&verifyPoint('head',x.definition)&&verifyPoint('head',x.evidence)&&verifyPoint('head',x.ddlDefinition)&&
     ![...a.map.values()].includes(x.caller.line)&&!baseRpc.links.some(y=>y.caller?.path===r.path&&y.caller?.owner===owner&&y.definition?.signature===x.definition.signature&&y.tableIdentity===x.tableIdentity&&y.column===x.column&&y.operation===x.operation));
   if(candidates.length!==1){add(r,candidates.length?'unresolved-multiple-new-witnesses':'unmapped-no-counterpart',{oldKey,owner,removedLine:b.line});continue}
   const x=candidates[0],newKey=JSON.stringify([x.caller.path,x.caller.blob,owner,x.caller.line,x.definition.signature,x.evidence.blob,x.evidence.line,x.tableIdentity,x.column,x.operation]);
   add(r,op==='returning-target'||op==='aggregate-order'?'syntax-counterpart-only':'same-scoped-static-operation-candidate',{oldKey,newKey,owner,removedLine:b.line,caller:x.caller,definition:x.definition,evidence:x.evidence,shapeSignature:x.shapeEvidence.signature});
  }catch{add(r,'unresolved-validation-error')}
 }
 const n=(which,k)=>rows.filter(x=>x[which]===k).length;
 for(const x of rows){if(x.oldKey&&n('oldKey',x.oldKey)>1||x.newKey&&n('newKey',x.newKey)>1)x.status='unresolved-multiset-collision';counts[x.status]=(counts[x.status]||0)+x.raw}
 return {status:'diagnostic-only',coverageComplete:false,databaseState:'not-verified',rawLostReferences:rows.reduce((n,r)=>n+r.raw,0),counts,rows};
}

// Offline proof verifier prototype. Input is prior native ACE owner-scoped evidence plus independently fetched exact route/SQL source and provider patch. It does not derive owner/shape from source itself or alter raw losses.
function mapExactPatch(oldText,newText,patch){
 const lines=s=>s.replace(/\n$/,"").split("\n"),old=lines(oldText),now=lines(newText),p=patch.split("\n");
 const map=new Map(),removed=new Set();let oi=1,ni=1,i=0;
 const same=()=>{if(old[oi-1]!==now[ni-1])throw Error("unequal unchanged source");map.set(oi++,ni++);};
 while(i<p.length){
  const h=/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(?:.*)$/.exec(p[i++]);if(!h)throw Error("invalid hunk");
  const [os,oc,ns,nc]=[Number(h[1]),Number(h[2]??1),Number(h[3]),Number(h[4]??1)];
  const oldStart=os+(oc===0?1:0),newStart=ns+(nc===0?1:0);
  if(oldStart<oi||newStart<ni||oldStart-oi!==newStart-ni)throw Error("hunk gap");
  while(oi<oldStart)same();
  let co=0,cn=0;
  while(i<p.length&&!p[i].startsWith("@@")){
   const l=p[i++];if(l==="\\ No newline at end of file")continue;
   const ch=l[0],value=l.slice(1);
   if(ch===" "){if(old[oi-1]!==value||now[ni-1]!==value)throw Error("context mismatch");same();co++;cn++}
   else if(ch==="-"){if(old[oi-1]!==value)throw Error("delete mismatch");removed.add(oi++);co++}
   else if(ch==="+"){if(now[ni-1]!==value)throw Error("insert mismatch");ni++;cn++}
   else throw Error("unsupported patch line");
  }
  if(co!==oc||cn!==nc)throw Error("hunk count mismatch");
 }
 if(old.length-oi!==now.length-ni)throw Error("tail mismatch");
 while(oi<=old.length)same();
 return {map,removed};
}


export {mapExactPatch};

/** Native exact Git reader. Caller supplies already validated immutable full catalogs.
 * Build comparison with same analyzer before invoking; do not use externally supplied compact manifests.
 */
export function exactTransitionEvidence({baseSha,headSha,repoDir=process.cwd(),execFileSync,createHash}){
 const sha=s=>typeof s==='string'&&/^[a-f0-9]{40}$/.test(s), safePath=p=>typeof p==='string'&&/^[a-zA-Z0-9_./\[\]()-]+$/.test(p)&&!p.startsWith('/')&&p.split('/').every(x=>x&&x!=='.'&&x!=='..');
 if(!sha(baseSha)||!sha(headSha)||baseSha===headSha)throw Error('invalid revisions');
 const run=(args,maxBuffer=4*1024*1024)=>execFileSync('git',['--literal-pathspecs',...args],{cwd:repoDir,encoding:'buffer',maxBuffer,env:{...process.env,GIT_NO_LAZY_FETCH:'1',GIT_TERMINAL_PROMPT:'0'}});
 const cache=new Map();
 function source(side,path){
  const revision=side==='base'?baseSha:side==='head'?headSha:null;
  if(!revision||!safePath(path))throw Error('invalid source');
  const key=JSON.stringify([revision,path]);if(cache.has(key))return cache.get(key);
  // Only regular tracked blobs are accepted; never follow symlinks or submodules.
  const entry=run(['ls-tree','-z',revision,'--',path]).toString('utf8');
  const m=/^100(?:644|755) blob ([a-f0-9]{40})\t([^\0]+)\0$/.exec(entry);
  if(!m||m[2]!==path)throw Error('unavailable exact regular source');
  const bytes=run(['cat-file','blob',m[1]]),text=bytes.toString('utf8');
  if(!Buffer.from(text,'utf8').equals(bytes)||createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex')!==m[1])throw Error('source identity mismatch');
  const value={sha:m[1],text,lines:text.replace(/\n$/,'').split('\n').length};cache.set(key,value);return value;
 }
 const verifyPoint=(side,x)=>{try{const s=source(side,x.path);return s.sha===x.blob&&Number.isSafeInteger(x.line)&&x.line>0&&x.line<=s.lines}catch{return false}};
 const getAlignment=path=>{
  const b=source('base',path),h=source('head',path);if(b.sha===h.sha)throw Error('unchanged route');
  const patch=run(['-c','core.quotepath=false','diff','--no-ext-diff','--no-color','--no-renames','--unified=0',baseSha,headSha,'--',path]).toString('utf8');
  const first=patch.indexOf('\n@@ ');if(first<0||!/^diff --git /.test(patch)||patch.slice(0,first).includes('Binary files'))throw Error('unsupported diff');
  const exact=mapExactPatch(b.text,h.text,patch.slice(first+1).replace(/\n$/,''));
  return {...exact,baseBlob:b.sha,headBlob:h.sha};
 };
 const classifyPriorEq=row=>{if(!verifyPoint('base',row))return null;return priorEqChain(source('base',row.path).text,row)};
 return {verifyPoint,getAlignment,classifyPriorEq};
}

/** Bounded sidecar. The host passes a callback measuring its whole manifest, so raw evidence has priority. */
export function addTransitionEvidence(comparison,fits){
 if(!comparison)return null;
 const {rows,...totals}=comparison,selected=[];
 const output=()=>({...totals,omittedEvidenceCount:rows.length-selected.length,evidence:[...selected]});
 // Counts are mandatory; host treats a too-tight mandatory floor as existing exit 2.
 for(const row of rows){selected.push(row);if(!fits(output()))selected.pop()}
 return output();
}

/** Native self-test of the narrow operation guard and comparator fail-closed behavior. */
export function selfTestPriorEqGuard(assert){
 const row={path:'app/api/example/route.ts',table:'jobs',column:'id',operation:'eq',origin:'direct-factory',clientKind:'admin',blob:'a'.repeat(40),line:1,fromLine:1,shapeEvidence:{signature:'s'},definition:{path:'ddl',blob:'b'.repeat(40),line:1,origin:'standard-migration'},tableIdentity:'public.jobs'};
 const factory={path:'lib/supabase-admin.ts',blob:'f'.repeat(40),importLine:1,returnLine:11};
 const rpcRow={status:'unique-static-ddl-shape',tableIdentity:row.tableIdentity,column:'id',operation:'update-where-eq',shapeEvidence:row.shapeEvidence,ddlDefinition:row.definition,caller:{kind:'literal-direct-factory',clientKind:'admin',owner:'POST',path:row.path,blob:'c'.repeat(40),line:1,factoryEvidence:factory},definition:{path:'rpc',blob:'d'.repeat(40),line:1,signature:'public.f()'},evidence:{path:'rpc',blob:'d'.repeat(40),line:2}};
 const ledger=links=>({scope:'explicit-rpc-sql-witnesses-only',coverageComplete:false,databaseState:'not-verified',migrationOrderComparable:true,links,witnessCount:links.length,unresolved:[],unresolvedCallerCount:0,linkedShapeCount:links.length});
 const args={columnComparison:{status:'comparable',contracts:[{...row,lostReferences:1,baseEvidence:[{}],headEvidence:[]}]},baseRead:{links:[row],observations:[{...row,owner:'POST',status:'literal-columns',columns:['id']}],factoryEvidenceByKind:{admin:factory}},headRead:{links:[],observations:[],factoryEvidenceByKind:{admin:factory}},baseRpc:ledger([]),headRpc:ledger([rpcRow]),getAlignment:()=>({map:new Map(),removed:new Set([1]),baseBlob:row.blob,headBlob:rpcRow.caller.blob}),verifyPoint:()=>true};
 const run=source=>compareOwnerScopedTransitions({...args,classifyPriorEq:r=>priorEqChain(source,r)});
 for(const [source,expected] of [
  ['db.from("jobs").update(payload).eq("id", input.id);','same-scoped-static-operation-candidate'],
  ['db.from("jobs").delete().eq("id", input.id);','unmapped-no-counterpart'],
  ['db.from("jobs").select("*").eq("id", input.id);','unresolved-prior-operation-chain'],
  ['db.from("jobs").update(make()).eq("id", input.id);','unresolved-prior-operation-chain'],
  ['db.from("jobs").update(payload).eq("id", input.id).eq("id", other);','unresolved-prior-operation-chain'],
  ['db.from("jobs") /* ambiguous */ .update(payload).eq("id", input.id);','unresolved-prior-operation-chain'],
 ]){const result=run(source);assert.equal(result.rows[0].status,expected);assert.equal(result.rawLostReferences,1);}
 assert.equal(compareOwnerScopedTransitions(args).rows[0].status,'unresolved-prior-operation-chain');
 assert.equal(args.columnComparison.contracts[0].lostReferences,1);
}
