// Reviewed CHECK source candidates, not an applied schema or an inferred SQL binding.
// Exact source/interval fingerprints intentionally invalidate on source drift.
import { createHash } from 'node:crypto';
export const REVIEWED_CHECK_SCOPE='same-create-conditional-nearby-and-reviewed-history-source-only-v5';
const hash=s=>createHash('sha256').update(s).digest('hex');
const canonical=x=>Array.isArray(x)?x.map(canonical):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])])):x;
const fingerprint=x=>hash(JSON.stringify(canonical(x)));
const attestationKey=x=>[x.path,x.blob,x.line,x.statementOrdinal,x.statementDigest].join(':');
const fenceReviews=new Map([
  [
    "supabase/migrations/20260812_fornexa_operational_core.sql:dc7502be6ec2ca79d45545949a48e1a199b7c27a:554:82:5f598089e607476b80f42bad9dc2606c7bee1bfafac8fdceac5c6e90f80a7cdf",
    "finite-trigger-ddl"
  ],
  [
    "supabase/migrations/20260812_fornexa_operational_core.sql:dc7502be6ec2ca79d45545949a48e1a199b7c27a:615:108:0ea864d450d71cf116c6b1189ab095d1f139c6bafa281b7f9d52a18dc2dad3db",
    "finite-rls"
  ],
  [
    "supabase/migrations/20260822231141_adr_classification_foundation.sql:21a4926cee5217202a547fbb35a94f7d1996fa07:309:251:bd420bac26356cf168a56562a0fcc95127145698cb7a78313a8b0fc9e8ed02ea",
    "finite-rls"
  ],
  [
    "supabase/migrations/20260825184549_customer_master_foundation.sql:77e53ac6022221c233257f56f9b66ebf12a9a589:142:346:ce0bb6a7d1e6dffb8714914c6b762180a32a061d396aef984fae110fb8e4fca9",
    "finite-trigger-ddl"
  ],
  [
    "supabase/migrations/20260825184549_customer_master_foundation.sql:77e53ac6022221c233257f56f9b66ebf12a9a589:156:347:7f9373753c9f61f994fae78e8d68c1271b9431bd4174ab8de51bb78f8e17e511",
    "finite-rls-acl"
  ],
  [
    "supabase/migrations/20260907153004_deca_public_url_lifecycle.sql:ccd577b660fef5ec732bea1753627cde2bc10229:6:514:c6aa6ed5dc4dd435003bd581d66ef0c578c17a9abfba17ed8f45c693edbddc0b",
    "catalog-filtered-check-drop"
  ],
  [
    "supabase/migrations/20260910094055_canonical_fiscal_address.sql:b3b4966d033cddfd24ad39f12e13b75727bb37fb:5:526:f89aa6de4bc7ce5500f403ec5c0e9af7d7dc79b89ed9f4465611f4925f4737e7",
    "read-only-precheck-with-raise"
  ],
  [
    "supabase/migrations/20261002224934_master_data_foundation.sql:05c942ea474a29ed8bcfbb5a71c7dff33f99dae4:325:575:ca1c9a293324348148f8b3b8ffb8fbe8a488d98b38a438ae235b9a2c48b5028b",
    "finite-trigger-ddl"
  ],
  [
    "supabase/migrations/20261002224934_master_data_foundation.sql:05c942ea474a29ed8bcfbb5a71c7dff33f99dae4:345:576:1ea6dee4c9124516d905b882b45b1c39d02ece2b66379bdb923b625b0d14f2dc",
    "finite-rls"
  ],
  [
    "supabase/migrations/20261007170430_products_tenant_scoped_references.sql:8ccb5b5eaa97acd8d2bfad508e914b747df1549a:21:583:9fc8d21fe95855bcaa5897537f12d117a6d8d793bc3ae219ff0578afdf831da5",
    "finite-select-precheck-with-raise"
  ],
  [
    "supabase/migrations/20261014090324_muelles_v1_core.sql:e6edb176c8ea7caf1c016ea49d38e2ed5bb4a81a:94:625:0040bdfc0d867d8a8532ae4559e571ad6ab79581704361e4ebd63497968b9324",
    "finite-rls-acl"
  ],
  [
    "supabase/migrations/20261017110000_wms_e1_core.sql:728e8c2c6450af2dc89faeb4f4dd8bd8f207d082:228:700:05349709a953ed6c6d04183758908803002baa16a41b73a6d12b3818cf585c0e",
    "finite-trigger-ddl"
  ],
  [
    "supabase/migrations/20261017110000_wms_e1_core.sql:728e8c2c6450af2dc89faeb4f4dd8bd8f207d082:243:701:85221e67c83906df890db04b252c3f3cf28f6bee30221d3a2c7a845b7e891200",
    "finite-rls-acl"
  ]
]);
// Reviewed ordered statement intervals; changes require a fresh source review.
const reviewedCandidates=new Map([
  // parties_status_check (statement 326, line 2)
  ["eceab41bf0aa9dcac9e43e09dd648021f7bc5e7bda9fad2ba768fe4cfcf41005","0d1df4211ab3e2a506e547c2539b229af11be5e33703f470636e26359cf55cb5"],
  // parties_status_check (statement 330, line 14)
  ["b9e78a4bc91452bcc28d8f4912eb22b87af6cd86f49a55341e59886372459246","bf8a514e340537baebff8b242dd5de5e5200df343b6458489ac72ddca9145a2e"],
  // regulatory_document_access_tokens_public_until_minimum_check (statement 515, line 28)
  ["ce45f2c8d152856c65ea400229e7ca5e4890c28f7481f40c8b3144348bcf1225","52805e9f264ed8da5db7ca90ab06e8802ce9459e865e3348b5beabeb9006389c"],
  // party_addresses_reserved_fiscal_code_check (statement 528, line 34)
  ["11634f78b8e3247df622b5460162135583033b0358f47c0c2163424cd54352ee","a39738168328b11ea187e3195b10e9af70e94b5957f3ca7b587e138bf4d075c6"],
  // dock_event_contract (statement 622, line 87)
  ["cc056c94f5406358818e108f7561f1223dc02735a70486a7d76daeb39db8c6f8","e70b17a733a94b90711bb181b4be900ed33d316f72a47196884d5ef085d60a6d"],
  // telemetry_auth_events_event_type_check (statement 653, line 25)
  ["ce8ae3df0cfab2401d05f52fd99c11afa28459fea976475ecd6e1ad8b4e54e12","bd5f77400f823aad990cd82fcf848f3efab3ce353597c4d0b5db40a6dc1e4f20"],
  // warehouse_tasks_task_type_check (statement 713, line 63)
  ["501e80b8edabe21b346d6444096f4839737cc71437fbded017138d900511c0a6","fad638f9fc17b45288b2f32ac6eeb862be10451bcd752a7b440523dea47187e8"],
  // warehouse_tasks_state_check (statement 715, line 71)
  ["90c67f6f4d88e0069a91598c016e5fa52d891f03367d2ddf9a3dc8abbf16b2e9","6947707c6248aae5d962c6c5d75e768440a064501d7cb68fe224cfd459fbc27f"],
  // user_tickets_resolved_at_consistent (statement 777, line 24)
  ["e6b53c5153169b307d40b4132a475106b65cf8be38b3441b9bd636faac8e91dd","a513c0f2aee32a7f083338ad026fd19fce215eac5786422839af6587e822c3a2"],
  // user_ticket_activity_kind_check (statement 781, line 44)
  ["2101b0825ee93ab3d845d5f710df31ca1b8e7f0e718cdd2f80b6b0eda78140f7","44ebd74040d30a19c8dbb447d1cb0247ec142d62479baef810b177ddc4e37e60"],
  // user_ticket_activity_author_kind_check (statement 781, line 46)
  ["5359210bfcd91f7239d4a661f85c56f8d17eca0234f60e6d169e625be7ba104c","dcd7703cf08b0bc3ca607f8ae75647c8547c8638598add9d68ff7921ecea9873"],
  // user_tickets_valid_attachments (statement 768, line 54)
  ["bcef4a96b7956b321275b883555735420a9b4fa60f42700e409563307cf452b0","e61e07c3d78aafc63f0df95933dc12f71e7e33e94b75f7fd83506c904218e80a"]
]);
function lexicalRule(stmt,row,parsers){
  const {splitSqlParts,lexSqlTopLevel}=parsers;
  const h=/^alter\s+table\s+([a-z_][a-z0-9_]*\.[a-z_][a-z0-9_]*)\s+/i.exec(stmt.text);
  if(!h||h[1].toLowerCase()!==row.sourceIdentity)return null;
  const parts=splitSqlParts(stmt.text.slice(h[0].length),h[0].length),part=parts?.[row.clauseIndex];
  const check=/^add\s+constraint\s+([a-z_][a-z0-9_]*)\s+check\s*\(/i.exec(part?.text??'');
  if(!check||check[1].toLowerCase()!==row.constraintName)return null;
  const tail=part.text.slice(check[0].length),lx=lexSqlTopLevel(tail);
  if(!lx||lx.close<0)return null;
  const predicate=tail.slice(0,lx.close);
  if(hash(predicate)!==row.predicateDigest)return null;
  return {predicate,offset:part.offset+check[0].length};
}
const point=(e)=>({path:e.path,blob:e.blob,line:e.line,statementOrdinal:e.statementOrdinal,statementDigest:e.statementDigest});
function historicalCandidate(rule,stmt,allColumns,allStatements,unqualifiedEvents,reviews,parsers){
  const {checkPredicateColumnReferences}=parsers;
  const lexical=lexicalRule(stmt,rule,parsers);
  if(!lexical)return {status:'unresolved',reason:'unsupported-rule-anchor',references:[]};
  const prior=allColumns.filter(e=>e.tableIdentity===rule.sourceIdentity&&(e.statementOrdinal<rule.statementOrdinal||e.statementOrdinal===rule.statementOrdinal&&e.clauseIndex<rule.clauseIndex));
  const declarations=prior.filter(e=>e.kind==='declare');
  const parsed=checkPredicateColumnReferences(lexical.predicate,declarations,offset=>stmt.line+(stmt.text.slice(0,lexical.offset+offset).match(/\n/g)||[]).length,true);
  if(parsed.reason!==null||!parsed.references.length)return {status:'unresolved',reason:parsed.reason??'no-source-column-argument',references:[]};
  const refs=[];
  for(const ref of parsed.references){
    const matches=declarations.filter(e=>e.column===ref.column);if(matches.length!==1)return {status:'unresolved',reason:'ambiguous-declaration',references:[]};
    const decl=matches[0];
    const afterDecl=e=>e.statementOrdinal>decl.statementOrdinal||e.statementOrdinal===decl.statementOrdinal&&e.clauseIndex>decl.clauseIndex;
    const history=prior.filter(e=>e.column===decl.column&&afterDecl(e));
    if(history.some(e=>e.kind!=='shape-mutation'))return {status:'unresolved',reason:'ambiguous-intervening-column-event',references:[]};
    if(unqualifiedEvents.some(e=>e.tableIdentity===rule.table&&e.column===ref.column&&afterDecl(e)&&(e.statementOrdinal<rule.statementOrdinal||e.statementOrdinal===rule.statementOrdinal&&e.clauseIndex<rule.clauseIndex)))return {status:'unresolved',reason:'ambiguous-unqualified-event',references:[]};
    const mid=allStatements.filter(e=>e.statementOrdinal>decl.statementOrdinal&&e.statementOrdinal<rule.statementOrdinal);
    const fences=mid.filter(s=>s.opaque).map(s=>({...point(s),disposition:reviews.get(attestationKey(s))??'unreviewed'}));
    if(fences.some(x=>x.disposition==='unreviewed'))return {status:'unresolved',reason:'unreviewed-opaque-interval',references:[]};
    // This prototype is a SOURCE CANDIDATE ledger. Explicit shape history and
    // opaque dispositions are retained, not used to certify effective schema.
    refs.push({...ref,source:{...point(decl),form:decl.form,clauseIndex:decl.clauseIndex,conditional:decl.conditional,definitionDigest:decl.definitionDigest},
      intervalDigest:hash(JSON.stringify(mid.map(s=>[s.path,s.blob,s.line,s.statementOrdinal,s.statementDigest]))),interveningStatements:mid.length,
      shapeHistory:history.map(x=>({...point(x),kind:x.kind,form:x.form,action:x.action,definitionDigest:x.definitionDigest})),opaqueFences:fences});
  }
  return {status:'reviewed-source-candidate-only',historicalBinding:'not-verified',databaseState:'not-verified',references:refs};
}

const ident='[a-z_][a-z0-9_]*',qid=ident+'\\.'+ident;
const header=new RegExp('^alter\\s+table\\s+('+qid+')\\s+','i');
const check=new RegExp('^add\\s+constraint\\s+('+ident+')\\s+check\\s*\\(([\\s\\S]+)\\)$','i');
const routine=new RegExp('^\\s*('+qid+')\\s*\\(\\s*('+ident+'(?:\\s*,\\s*'+ident+')*)\\s*\\)\\s*$','i');
const add=new RegExp('^add\\s+column\\s+('+ident+')\\s+','i');
const lineAt=(text,start,offset)=>start+(text.slice(0,offset).match(/\n/g)||[]).length;
function directWitness(stmt,parsers){
  const {splitSqlParts,lexSqlTopLevel,explicitColumnsInStatement,explicitCheckInventoryInStatement}=parsers;
  const text=stmt.text,start=stmt.startLine,h=header.exec(text);if(!h)return null;
  const tail=text.slice(h[0].length),lex=lexSqlTopLevel(tail),parts=splitSqlParts(tail,h[0].length);
  if(!lex||!parts||parts.length<2||parts.length!==lex.commas.length+1)return null;
  const last=parts.at(-1),c=check.exec(last.text);if(!c)return null;
  const call=routine.exec(c[2]);if(!call)return null;
  const args=call[2].toLowerCase().split(/\s*,\s*/);
  if(new Set(args).size!==args.length)return null;
  const table=h[1].toLowerCase(),cols=explicitColumnsInStatement(text,start),inv=explicitCheckInventoryInStatement(text,start);
  if(cols.issues.length||cols.shapeIssues.length||inv.issues.length||inv.rows.length!==1||cols.rows.length!==parts.length-1)return null;
  const row=inv.rows[0];
  if(row.kind!=='check-declaration'||row.form!=='alter-table'||row.sourceIdentity!==table||row.column!==null||
    row.clauseIndex!==parts.length-1||row.constraintName!==c[1].toLowerCase()||row.predicateDigest!==hash(c[2])||
    inv.predicateColumns[0]?.status!=='unresolved')return null;
  const declarations=new Map();
  for(let i=0;i<parts.length-1;i++){
    const m=add.exec(parts[i].text),d=cols.rows[i];
    if(!m||!d||d.kind!=='declare'||d.form!=='add-column'||d.conditional||d.tableIdentity!==table||
      d.clauseIndex!==i||d.column!==m[1].toLowerCase()||declarations.has(d.column))return null;
    declarations.set(d.column,d);
  }
  if(args.some(a=>!declarations.has(a)))return null;
  const predicateOffset=last.offset+c[0].lastIndexOf(c[2]);
  const argsOffset=predicateOffset+call[0].lastIndexOf(call[2]);
  const tokens=[...call[2].matchAll(/[a-z_][a-z0-9_]*/gi)];
  if(tokens.length!==args.length)return null;
  return {table,constraint:row.constraintName,ruleLine:row.line,ruleClauseIndex:row.clauseIndex,predicateDigest:row.predicateDigest,
    routineCall:{sourceIdentity:call[1].toLowerCase(),argumentColumns:args,routineBinding:'not-verified'},
    references:args.map((column,i)=>{const d=declarations.get(column);return {column,declarationLine:d.line,declarationClauseIndex:d.clauseIndex,definitionDigest:d.definitionDigest,conditional:false,referenceLines:[lineAt(text,start,argsOffset+tokens[i].index)]}}),
    sourceOnly:true,databaseState:'not-verified',historicalBinding:'not-verified'};
}

function rulePoint(rule,stmt){return {path:rule.path,blob:rule.blob,line:rule.line,statementOrdinal:rule.statementOrdinal,clauseIndex:rule.clauseIndex,predicateDigest:rule.predicateDigest,statementDigest:stmt.statementDigest};}
function belongsToRule(source,rule){return source.path===rule.path&&source.blob===rule.blob&&source.statementOrdinal===rule.statementOrdinal;}
function sourceRefMatches(ref,history,table){
  const s=ref.source;
  return Array.isArray(history)&&history.some(e=>e&&e.origin==='standard-migration'&&e.tableIdentity===table&&e.column===ref.column&&e.kind==='declare'&&
    e.path===s.path&&e.blob===s.blob&&e.line===s.line&&e.clauseIndex===s.clauseIndex&&e.form===s.form&&e.conditional===s.conditional&&e.definitionDigest===s.definitionDigest)&&
    ref.shapeHistory.every(x=>history.some(e=>e&&e.origin==='standard-migration'&&e.tableIdentity===table&&e.column===ref.column&&
      e.path===x.path&&e.blob===x.blob&&e.line===x.line&&e.kind===x.kind&&e.form===x.form&&e.action===x.action&&e.definitionDigest===x.definitionDigest));
}
function validCandidate(candidate,parent,columnLineage,opaque){
  if(!candidate||candidate.status!=='reviewed-source-candidate-only'||candidate.databaseState!=='not-verified'||candidate.historicalBinding!=='not-verified'||
    candidate.table!==parent.sourceIdentity||candidate.constraint!==parent.constraintName||!candidate.rule||
    ['path','blob','line','statementOrdinal','clauseIndex','predicateDigest'].some(k=>candidate.rule[k]!==parent[k])||
    !Array.isArray(candidate.references)||!candidate.references.length||!Array.isArray(columnLineage?.columns))return false;
  const key=fingerprint(candidate.rule);
  if(reviewedCandidates.get(key)!==fingerprint(candidate))return false;
  if(candidate.mode!=='reviewed-history'&&candidate.mode!=='same-alter-direct-routine')return false;
  const direct=candidate.mode==='same-alter-direct-routine';
  if(direct&&(!candidate.routineCall||candidate.routineCall.routineBinding!=='not-verified'||!Array.isArray(candidate.routineCall.argumentColumns)||
    JSON.stringify(candidate.routineCall.argumentColumns)!==JSON.stringify(candidate.references.map(r=>r.column))))return false;
  if(!direct&&Object.hasOwn(candidate,'routineCall'))return false;
  const names=new Set();
  for(const ref of candidate.references){
    if(!ref||names.has(ref.column)||!ref.source||!Array.isArray(ref.shapeHistory)||!Array.isArray(ref.opaqueFences)||!Array.isArray(ref.referenceLines)||
      !ref.referenceLines.length||ref.referenceLines.some((line,i)=>!Number.isSafeInteger(line)||line<parent.line||(i>0&&line<=ref.referenceLines[i-1])))return false;
    names.add(ref.column);
    const s=ref.source;
    if(s.statementOrdinal>parent.statementOrdinal||(s.statementOrdinal===parent.statementOrdinal&&s.clauseIndex>=parent.clauseIndex)||
      ref.declarationLine!==s.line||ref.declarationClauseIndex!==s.clauseIndex||ref.definitionDigest!==s.definitionDigest||ref.conditional!==s.conditional)return false;
    if(direct&&(!belongsToRule(s,parent)||s.conditional||s.form!=='add-column'||ref.interveningStatements||ref.shapeHistory.length||ref.opaqueFences.length))return false;
    const matches=columnLineage.columns.filter(x=>x?.identity===candidate.table+'.'+ref.column&&x.tableIdentity===candidate.table&&x.column===ref.column);
    if(matches.length!==1||!sourceRefMatches(ref,matches[0].history,candidate.table))return false;
    if(ref.opaqueFences.some(x=>!fenceReviews.has(attestationKey(x))||fenceReviews.get(attestationKey(x))!==x.disposition||
      !opaque?.some(e=>e&&!e.rollback&&e.path===x.path&&e.blob===x.blob&&e.line===x.line)))return false;
  }
  return true;
}
export function reviewedCheckCandidateFingerprint(candidate,parent,lineage){
  return validCandidate(candidate,parent,lineage?.columnLineage,lineage?.opaqueStatements)?fingerprint(candidate):null;
}
export function attachReviewedCheckCandidates({ordered,opaque,checkRows,checkPredicateRows,columnLineage,parsers}){
  // Synthetic/unreviewed rules need no expensive interval scan.
  const possible=checkPredicateRows.filter(r=>r.status==='unresolved'&&r.reason==='alter-history-not-proven');
  if(!possible.length)return;
  const {scanStatements,explicitColumnsInStatement}=parsers;
  const statements=[],qualified=[],unqualified=[],opaquePoints=new Set(opaque.filter(s=>!s.rollback).map(s=>s.path+':'+s.line));
  let ordinal=0;
  for(const f of ordered){
    const scanned=scanStatements(f.code);if(!scanned)return;
    for(const st of scanned){
      ordinal++;if(f.rollback)continue;
      const meta={path:f.path,blob:f.blob,line:st.startLine,statementOrdinal:ordinal,statementDigest:hash(st.text)};
      statements.push({...meta,text:st.text,opaque:opaquePoints.has(f.path+':'+st.startLine)});
      for(const x of explicitColumnsInStatement(st.text,st.startLine).rows)qualified.push({...meta,...x});
      for(const x of explicitColumnsInStatement(st.text,st.startLine,{unqualified:true}).rows)unqualified.push({...meta,...x});
    }
  }
  for(const row of possible){
    const parent=checkRows.find(x=>x.kind==='check-declaration'&&x.path===row.path&&x.blob===row.blob&&x.statementOrdinal===row.statementOrdinal&&x.clauseIndex===row.clauseIndex&&x.checkIndex===row.checkIndex&&x.predicateDigest===row.predicateDigest);
    const stmt=statements.find(s=>s.statementOrdinal===row.statementOrdinal);
    if(!parent||!stmt||stmt.path!==parent.path||stmt.blob!==parent.blob)continue;
    const rule=rulePoint(parent,stmt);
    if(!reviewedCandidates.has(fingerprint(rule)))continue;
    let candidate={table:parent.sourceIdentity,constraint:parent.constraintName,rule,mode:'reviewed-history',...historicalCandidate(parent,stmt,qualified,statements,unqualified,fenceReviews,parsers)};
    if(candidate.status!=='reviewed-source-candidate-only'){
      const d=directWitness({...stmt,startLine:stmt.line},parsers);
      if(!d)continue;
      const refs=d.references.map(ref=>{
        const match=qualified.find(e=>e.path===parent.path&&e.blob===parent.blob&&e.statementOrdinal===parent.statementOrdinal&&e.clauseIndex===ref.declarationClauseIndex&&e.column===ref.column&&e.line===ref.declarationLine&&e.definitionDigest===ref.definitionDigest);
        return match?{...ref,source:{...point(match),form:match.form,clauseIndex:match.clauseIndex,conditional:match.conditional,definitionDigest:match.definitionDigest},intervalDigest:hash('[]'),interveningStatements:0,shapeHistory:[],opaqueFences:[]}:null;
      });
      if(refs.some(x=>!x))continue;
      candidate={table:parent.sourceIdentity,constraint:parent.constraintName,rule,mode:'same-alter-direct-routine',status:'reviewed-source-candidate-only',historicalBinding:'not-verified',databaseState:'not-verified',references:refs,routineCall:d.routineCall};
    }
    if(validCandidate(candidate,parent,columnLineage,opaque))row.historicalSourceCandidates=candidate;
  }
}

export function selfTestReviewedCheckCandidates(assert,parsers){
  const {scanStatements}=parsers;
  const one=sql=>{const stmts=scanStatements(sql);return stmts?.length===1?directWitness(stmts[0],parsers):null;};
  const raw='ALTER TABLE public.ticket ADD COLUMN a jsonb, ADD COLUMN b jsonb, ADD CONSTRAINT valid CHECK (private.valid(a,b))';
  const d=one(raw);
  assert.deepEqual(d.references.map(x=>x.column),['a','b']);
  assert.deepEqual(one(raw.replace('private.valid(a,b)','private.valid(b,a)')).routineCall.argumentColumns,['b','a']);
  for(const sql of [raw.replace('private.valid','valid'),raw.replace('private.valid(a,b)','private.valid(a,a)'),
    raw.replace('private.valid(a,b)','private.valid(a,c)'),raw.replace('private.valid(a,b)','private.valid(a::jsonb,b)'),
    raw.replace('ADD COLUMN a','ADD COLUMN IF NOT EXISTS a'),raw.replace('ADD COLUMN b jsonb,','ADD COLUMN b jsonb,,'),
    raw.replace('ADD COLUMN b jsonb,','ADD COLUMN b jsonb; ALTER TABLE public.ticket'),
    raw+', ADD COLUMN c int'])assert.equal(one(sql),null);
  const columns=['a','b'].map((column,i)=>({column,line:i+1,clauseIndex:i,definitionDigest:'f'.repeat(64),conditional:false}));
  for(const [sql,refs] of [["a = any (array['X'::text,'Y'::text])",['a']],["a is distinct from b",['a','b']],["a not like 'X%' AND b IS NULL",['a','b']]]){
    assert.notEqual(parsers.checkPredicateColumnReferences(sql,columns,()=>1).reason,null);
    const parsed=parsers.checkPredicateColumnReferences(sql,columns,()=>1,true);
    assert.equal(parsed.reason,null);assert.deepEqual(parsed.references.map(x=>x.column),refs);
  }
  for(const sql of ["a = any (array[b::text])","a = any (array['X'::int])","a = any (array['X'])","a = any (array[])","a = any (select b)",
    "a = any (array['X'::text]::text[])","a like b","a like 'X' escape '!'","a is distinct from missing"])
    assert.notEqual(parsers.checkPredicateColumnReferences(sql,columns,()=>1,true).reason,null);
  assert.equal(reviewedCheckCandidateFingerprint(null,{},{}),null);
  assert.equal(reviewedCheckCandidateFingerprint({status:'reviewed-source-candidate-only',historicalBinding:'verified'}, {}, {}),null);
}
