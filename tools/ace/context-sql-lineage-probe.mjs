// Static SQL routine history only. This never determines applied database state.
import { createHash } from 'node:crypto';
import { attachReviewedCheckCandidates, REVIEWED_CHECK_SCOPE, selfTestReviewedCheckCandidates } from './context-sql-check-history.mjs';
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

// Static FK declarations only. Words inside quoted literals, nested expressions and DO bodies are not references.
const ident='[a-z_][a-z0-9_]*', qid=ident+'\\.'+ident;
const identifierList=new RegExp('^'+ident+'(?:\\s*,\\s*'+ident+')*$','i');
function lexSqlTopLevel(text) {
  let quote='',dollar='',paren=0,bracket=0;const words=[],commas=[];let close=-1;
  for(let i=0;i<text.length;i++){
    const c=text[i],n=text[i+1];
    if(dollar){if(text.startsWith(dollar,i)){i+=dollar.length-1;dollar='';}continue;}
    if(quote){
      if(c===quote){if(n===quote)i++;else quote='';}
      else if(c==='\\'&&quote==="'")return null; // conservative: E strings/escape contexts not interpreted
      continue;
    }
    if(c==="'"||c==='"'){quote=c;continue;}
    if(c==='$'){const d=/^\$(?:[a-zA-Z_][a-zA-Z0-9_]*)?\$/.exec(text.slice(i));if(d){dollar=d[0];i+=dollar.length-1;continue;}}
    if(c==='('){paren++;continue;}
    if(c===')'){if(paren===0){close=i;break;}paren--;continue;}
    if(c==='['){bracket++;continue;}
    if(c===']'){if(!bracket)return null;bracket--;continue;}
    if(paren||bracket)continue;
    if(c===','){commas.push(i);continue;}
    if(/[a-z_]/i.test(c)&&!/[a-z0-9_$]/i.test(text[i-1]??'')){
      const m=/^[a-z_][a-z0-9_$]*/i.exec(text.slice(i));words.push({text:m[0].toLowerCase(),at:i,end:i+m[0].length});i+=m[0].length-1;
    }
  }
  if(quote||dollar||paren||bracket)return null;
  return {words,commas,close};
}
function splitSqlParts(text,offset=0){
  const lex=lexSqlTopLevel(text);if(!lex||lex.close!==-1)return null;
  const result=[];let start=0;
  for(const end of [...lex.commas,text.length]){
    const raw=text.slice(start,end),trim=raw.trim();if(trim)result.push({text:trim,offset:offset+start+raw.search(/\S/)});
    start=end+1;
  }
  return result;
}
function fkColumns(raw){const s=raw.trim();if(!identifierList.test(s))return null;const cols=s.toLowerCase().split(/\s*,\s*/);return new Set(cols).size===cols.length?cols:null;}
function parseFkTail(raw,sourceColumns) {
  // Explicit common FK actions, no expression or inferred target column.
  const tail=raw.trim();let rest=tail,seen=new Set(),actions={};
  while(rest){
    const m=/^(?:on\s+(delete|update)\s+(no\s+action|restrict|cascade|set\s+null|set\s+default)(?:\s*\(([^()]*)\))?|match\s+(full|simple|partial)|((?:not\s+)?deferrable)|initially\s+(deferred|immediate)|(not\s+valid)|(?:not\s+null|unique|primary\s+key))(?=\s|$)/i.exec(rest);
    if(!m)return null;
    const key=m[1]?.toLowerCase()??(m[4]?'match':m[5]?'deferrable':m[6]?'initially':m[7]?'not-valid':null);
    if(key){if(seen.has(key))return null;seen.add(key);actions[key]=(m[2]??m[4]??m[5]??m[6]??m[7]).toLowerCase().replace(/\s+/g,' ');
      if(m[3]){const cols=fkColumns(m[3]);if(key!=='delete'||!['set null','set default'].includes(actions[key])||!cols||cols.some(c=>!sourceColumns.includes(c)))return null;actions.deleteColumns=cols;}}
    rest=rest.slice(m[0].length).trim();
  }
  return actions;
}
function parseFkPart(text) {
  const lx=lexSqlTopLevel(text);if(!lx||lx.close!==-1)return null;
  const hits=lx.words.filter(w=>w.text==='references');if(hits.length!==1)return null;
  const ref=hits[0],prefix=text.slice(0,ref.at).trim(),suffix=text.slice(ref.end);
  const target=new RegExp('^\\s*('+qid+')\\s*\\(([^()]*)\\)([\\s\\S]*)$','i').exec(suffix);
  if(!target)return null;
  const toColumns=fkColumns(target[2]);if(!toColumns)return null;
  const explicit=new RegExp('^(?:constraint\\s+('+ident+')\\s+)?foreign\\s+key\\s*\\(([^()]*)\\)$','i').exec(prefix);
  let name=null,fromColumns=null;
  if(explicit){name=explicit[1]?.toLowerCase()??null;fromColumns=fkColumns(explicit[2]);}
  else{
    const col=new RegExp('^(?:add\\s+column\\s+(?:if\\s+not\\s+exists\\s+)?)?('+ident+')\\s+(.+)$','is').exec(prefix);
    if(!col||['constraint','foreign','unique','primary','exclude','check','add','drop'].includes(col[1].toLowerCase()))return null;
    fromColumns=[col[1].toLowerCase()];
    const named=new RegExp('\\bconstraint\\s+('+ident+')\\s*$','i').exec(col[2]);name=named?.[1].toLowerCase()??null;
  }
  if(!fromColumns||fromColumns.length!==toColumns.length)return null;
  const actions=parseFkTail(target[3],fromColumns);if(!actions)return null;
  return {constraintName:name,sourceColumns:fromColumns,targetIdentity:target[1].toLowerCase(),targetColumns:toColumns,actions};
}
export function explicitForeignKeysInStatement(text,startLine) {
  const create=new RegExp('^create\\s+table\\s+(?:if\\s+not\\s+exists\\s+)?('+qid+')\\s*\\(','i').exec(text);
  const alter=new RegExp('^alter\\s+table\\s+(?:if\\s+exists\\s+)?(?:only\\s+)?('+qid+')\\s+','i').exec(text);
  const head=create??alter;if(!head)return {declarations:[],drops:[],issues:[]};
  const sourceIdentity=head[1].toLowerCase();let parts=null;
  if(create){const after=text.slice(head[0].length),lex=lexSqlTopLevel(after);if(lex?.close>=0)parts=splitSqlParts(after.slice(0,lex.close),head[0].length);}
  else parts=splitSqlParts(text.slice(head[0].length),head[0].length);
  if(!parts)return {declarations:[],drops:[],issues:[{line:startLine,reason:'unsupported-table-list'}]};
  const declarations=[],drops=[],issues=[];
  for(const [clauseIndex,part] of parts.entries()){
    const line=startLine+(text.slice(0,part.offset).match(/\n/g)||[]).length;
    const lx=lexSqlTopLevel(part.text);if(!lx){issues.push({line,reason:'unsupported-fk-lexical-context'});continue;}
    if(alter){
      const d=new RegExp('^drop\\s+constraint\\s+(?:if\\s+exists\\s+)?('+ident+')(?:\\s+(?:cascade|restrict))?$','i').exec(part.text);
      if(d){drops.push({sourceIdentity,constraintName:d[1].toLowerCase(),line,clauseIndex});continue;}
    }
    if(!lx.words.some(w=>w.text==='references'))continue;
    const body=alter?part.text.replace(/^add\s+(?=constraint\b|foreign\b)/i,''):part.text;
    const fk=parseFkPart(body);
    if(!fk){issues.push({line,reason:'unsupported-fk-declaration'});continue;}
    declarations.push({sourceIdentity,...fk,line,clauseIndex,form:create?'create-table':'alter-table'});
  }
  return {declarations,drops,issues};
}

// Narrow source-only evidence of explicit named CHECK declarations. No inferred constraint names.
export function explicitNamedChecksInStatement(text,startLine) {
  const create=new RegExp('^create\\s+table\\s+(?:if\\s+not\\s+exists\\s+)?('+qid+')\\s*\\(','i').exec(text);
  const alter=new RegExp('^alter\\s+table\\s+(?:if\\s+exists\\s+)?(?:only\\s+)?('+qid+')\\s+','i').exec(text);
  const head=create??alter;if(!head)return [];
  const tail=text.slice(head[0].length);
  let parts;
  if(create){const lex=lexSqlTopLevel(tail);if(lex?.close>=0)parts=splitSqlParts(tail.slice(0,lex.close),head[0].length);}
  else parts=splitSqlParts(tail,head[0].length);
  if(!parts)return [];
  const out=[];
  for(const [clauseIndex,part] of parts.entries()){
    const lex=lexSqlTopLevel(part.text);if(!lex||lex.close!==-1)continue;
    for(const [i,w] of lex.words.entries()){
      if(w.text!=='constraint'||lex.words[i+2]?.text!=='check')continue;
      if(alter&&!/^add\s+constraint\s/i.test(part.text))continue;
      // Column-level named CHECK in CREATE TABLE is allowed; quoted/nested matches are not.
      const raw=part.text.slice(w.at),m=new RegExp('^constraint\\s+('+ident+')\\s+check\\s*\\(','i').exec(raw);
      if(!m)continue;
      const body=raw.slice(m[0].length),balanced=lexSqlTopLevel(body);
      if(!balanced||balanced.close<0||!body.slice(0,balanced.close).trim())continue;
      const rest=body.slice(balanced.close+1).trim();
      if(alter&&rest&&!/^not\s+valid$/i.test(rest))continue;
      const line=startLine+(text.slice(0,part.offset+w.at).match(/\n/g)||[]).length;
      out.push({sourceIdentity:head[1].toLowerCase(),constraintName:m[1].toLowerCase(),line,clauseIndex,
        declarationKind:'named-check',form:create?'create-table':'alter-table',
        definitionDigest:createHash('sha256').update(raw.slice(0,m[0].length+balanced.close+1),'utf8').digest('hex')});
    }
  }
  return out;
}

// Source CHECK declaration inventory. No generated names, schema inference or database validation state.
// VALIDATE CONSTRAINT is an independent named operation; it need not refer to a CHECK constraint.
// A deliberately small expression grammar for same-statement source identifiers.
// Never resolves SQL functions/types or infers the current database schema.
function checkPredicateColumnReferences(predicate, declarations, lineAt, historical=false) {
  const unknown=reason=>({status:'unresolved',reason,references:[]});
  if(predicate.length>16384)return unknown('predicate-budget');
  const tokens=[];
  for(let at=0;at<predicate.length;){
    const tail=predicate.slice(at),space=/^\s+/.exec(tail);
    if(space){at+=space[0].length;continue;}
    const m=(historical?/^(?:'(?:[^'\\]|'')*'|(?:\d+(?:\.\d+)?)(?:[eE][+-]?\d+)?|[a-z_][a-z0-9_]*|<=|>=|<>|!=|::|[(),\[\]+*/%<>=~-])/i:/^(?:'(?:[^'\\]|'')*'|(?:\d+(?:\.\d+)?)(?:[eE][+-]?\d+)?|[a-z_][a-z0-9_]*|<=|>=|<>|!=|[(),+*/%<>=~-])/i).exec(tail);
    if(!m)return unknown('unsupported-predicate-token');
    const raw=m[0],value=raw.toLowerCase(),kind=raw[0]==="'"?'string':/^\d/.test(raw)?'number':/^[a-z_]/i.test(raw)?'word':'symbol';
    tokens.push({value,kind,at});at+=raw.length;
    if(tokens.length>1024)return unknown('predicate-budget');
  }
  let i=0,depth=0,reason='unsupported-predicate-grammar';const found=new Map();
  const peek=()=>tokens[i]?.value;
  const take=value=>peek()===value?(i++,true):false;
  const need=value=>{if(!take(value))throw Error(reason);};
  const nested=fn=>{if(++depth>64){reason='predicate-budget';throw Error(reason);}try{fn();}finally{depth--;}};
  const knownFunctions=new Set(['length','char_length','lower','upper','trim','btrim','isfinite','abs','coalesce','greatest','least','round','jsonb_typeof','octet_length']);
  const reserved=new Set(['and','or','not','is','in','between','null','true','false','interval','case','when','then','else','end','cast','as','select','from','exists','array','distinct','like','ilike','collate','current_date','current_time','current_timestamp','localtime','localtimestamp','session_user','current_user','user','current_role','current_catalog','current_schema']);
  const primary=()=>{
    if(take('(')){nested(expression);need(')');return;}
    const t=tokens[i++];if(!t)throw Error(reason);
    if(t.kind==='number'||t.kind==='string')return;
    if(t.kind!=='word')throw Error(reason);
    if(['null','true','false'].includes(t.value))return;
    if(t.value==='interval'){if(tokens[i++]?.kind!=='string')throw Error(reason);return;}
    if(take('(')){
      if(!knownFunctions.has(t.value)){reason='unsupported-predicate-function';throw Error(reason);}
      nested(expression);while(take(','))nested(expression);need(')');return;
    }
    if(reserved.has(t.value))throw Error(reason);
    const candidates=declarations.filter(d=>d.column===t.value);
    if(candidates.length!==1){reason=candidates.length?'ambiguous-same-statement-column':'unknown-same-statement-column';throw Error(reason);}
    const d=candidates[0];if(!found.has(t.value))found.set(t.value,{column:t.value,declarationLine:d.line,declarationClauseIndex:d.clauseIndex,definitionDigest:d.definitionDigest,conditional:d.conditional,referenceLines:[]});
    const v=found.get(t.value),line=lineAt(t.at);
    if(!v.referenceLines.includes(line))v.referenceLines.push(line);
  };
  const unary=()=>{if(take('+')||take('-'))nested(unary);else primary();};
  const product=()=>{unary();while(['*','/','%'].includes(peek())){i++;unary();}};
  const sum=()=>{product();while(['+','-'].includes(peek())){i++;product();}};
  const compare=()=>{
    sum();
    if(historical&&take('=')){
      if(take('any')) {
        need('(');need('array');need('[');
        const item=()=>{if(tokens[i++]?.kind!=='string')throw Error(reason);need('::');need('text');};
        item();while(take(','))item();need(']');need(')');return;
      }
      sum();return;
    }
    if(['=','<>','!=','<','>','<=','>=','~'].includes(peek())){i++;sum();return;}
    if(take('is')){take('not');if(historical&&take('distinct')){need('from');sum();return;}if(!['null','true','false'].includes(peek()))throw Error(reason);i++;return;}
    const neg=take('not');
    if(historical&&take('like')){if(tokens[i++]?.kind!=='string')throw Error(reason);return;}
    if(take('between')){sum();need('and');sum();return;}
    if(take('in')){need('(');nested(expression);while(take(','))nested(expression);need(')');return;}
    if(neg)throw Error(reason);
  };
  const logicalNot=()=>{if(take('not'))nested(logicalNot);else compare();};
  const conjunction=()=>{logicalNot();while(take('and'))logicalNot();};
  function expression(){conjunction();while(take('or'))conjunction();}
  try{expression();if(i!==tokens.length)throw Error(reason);}catch{return unknown(reason);}
  return {status:'same-create-source-witnesses',reason:null,references:[...found.values()].sort((a,b)=>a.column.localeCompare(b.column))};
}

export function explicitCheckInventoryInStatement(text,startLine,nearby=null) {
  const pattern='(?:'+ident+'\\.)?'+ident;
  const create=new RegExp('^create\\s+table\\s+(?:if\\s+not\\s+exists\\s+)?('+pattern+')\\s*\\(','i').exec(text);
  const alter=new RegExp('^alter\\s+table\\s+(?:if\\s+exists\\s+)?(?:only\\s+)?('+pattern+')\\s+','i').exec(text);
  const head=create??alter,rows=[],issues=[],predicateColumns=[];
  if(!head){
    if(/^(?:create\s+(?:(?:temporary|temp|unlogged)\s+)?table|alter\s+table)\b/i.test(text)&&/\b(?:check|validate\s+constraint)\b/i.test(text))
      issues.push({line:startLine,reason:'unsupported-check-table-header'});
    return {rows,issues,predicateColumns};
  }
  const [schema,table]=head[1].includes('.')?head[1].toLowerCase().split('.'):[null,head[1].toLowerCase()];
  const sourceIdentity=schema?schema+'.'+table:null;
  const tail=text.slice(head[0].length);
  let parts;
  if(create){const l=lexSqlTopLevel(tail);if(l?.close>=0)parts=splitSqlParts(tail.slice(0,l.close),head[0].length);}
  else parts=splitSqlParts(tail,head[0].length);
  if(!parts)return {rows,issues:[{line:startLine,reason:'unsupported-check-table-list'}]};
  const lineAt=offset=>startLine+(text.slice(0,offset).match(/\n/g)||[]).length;
  const columnSource=schema?explicitColumnsInStatement(text,startLine):null;
  for(const [clauseIndex,part] of parts.entries()){
    const l=lexSqlTopLevel(part.text),base={schema,table,sourceIdentity,clauseIndex};
    if(!l||l.close!==-1){issues.push({line:lineAt(part.offset),reason:'unsupported-check-clause'});continue;}
    const issue=(w,reason)=>issues.push({...base,line:lineAt(part.offset+(w?.at??0)),reason});
    const validate=alter&&new RegExp('^validate\\s+constraint\\s+('+ident+')$','i').exec(part.text);
    if(validate){rows.push({...base,kind:'validate-constraint',constraintName:validate[1].toLowerCase(),line:lineAt(part.offset),constraintType:'not-verified'});continue;}
    if(alter&&/^validate\s+constraint\b/i.test(part.text)){issue(null,'unsupported-validate-constraint');continue;}
    let checkIndex=0;
    for(const [i,w] of l.words.entries()){
      if(w.text!=='check')continue;
      const after=part.text.slice(w.end),open=/^\s*\(/.exec(after);
      if(!open)continue;
      const named=l.words[i-2]?.text==='constraint'&&new RegExp('^'+ident+'$','i').test(l.words[i-1]?.text??'');
      const name=named?l.words[i-1].text:null;
      if(!named&&l.words[i-1]?.text==='constraint'){issue(w,'unsupported-check-name');continue;}
      const at=named?l.words[i-2].at:w.at,rawPrefix=part.text.slice(0,at).trim();
      if(named&&!new RegExp('^constraint\\s+'+ident+'\\s+check$','i').test(part.text.slice(at,w.end))){issue(w,'unsupported-check-name');continue;}
      let prefix=rawPrefix;
      if(alter){if(!/^add(?:\s|$)/i.test(prefix)){issue(w,'unsupported-alter-check');continue;}
        prefix=prefix.replace(/^add(?:\s+|$)/i,'');}
      let column=null;
      if(prefix){
        if(alter)prefix=prefix.replace(/^column\s+(?:if\s+not\s+exists\s+)?/i,'');
        const col=new RegExp('^('+ident+')\\s+('+pattern+')(?:\\s|\\(|\\[|$)','i').exec(prefix);
        if(!col||reservedTableParts.has(col[1].toLowerCase())||reservedTableParts.has(col[2].toLowerCase())||
           /\b(?:default|collate|with|as)\s*$/i.test(prefix)||!/[\w\'\")\]]$/.test(prefix)){issue(w,'unsupported-check-column');continue;}
        column=col[1].toLowerCase();
      }
      const predicate=after.slice(open[0].length),balanced=lexSqlTopLevel(predicate);
      if(!balanced||balanced.close<0||!predicate.slice(0,balanced.close).trim()){issue(w,'unsupported-check-predicate');continue;}
      let rest=predicate.slice(balanced.close+1).trim(),noInherit=false,notValid=false;
      if(/^no\s+inherit(?:\s|$)/i.test(rest)){noInherit=true;rest=rest.replace(/^no\s+inherit\s*/i,'');}
      if(/^not\s+valid(?:\s|$)/i.test(rest)){notValid=true;rest=rest.replace(/^not\s+valid\s*/i,'');}
      // A column may have subsequent ordinary column clauses. Unknown suffixes are explicit diagnostics.
      if((notValid&&(!alter||column!==null))||rest&&(!column||! /^(?:constraint\s|check\s*\(|not\s+null\b|null\b|unique\b|primary\s+key\b|references\s|default\s|collate\s)/i.test(rest))){
        issue(w,'unsupported-check-suffix');continue;
      }
      rows.push({...base,kind:'check-declaration',constraintName:name,column,form:create?'create-table':'alter-table',
        line:lineAt(part.offset+w.at),checkIndex:checkIndex++,notValid,noInherit,
        predicateDigest:createHash('sha256').update(predicate.slice(0,balanced.close),'utf8').digest('hex')});
      const row=rows.at(-1),reason=!create?'alter-history-not-proven':!schema?'unqualified-table':columnSource.issues.length?'partial-same-statement-columns':null;
      let evidence=reason?{status:'unresolved',reason,references:[]}:checkPredicateColumnReferences(
        predicate.slice(0,balanced.close),columnSource.rows.filter(d=>d.kind==='declare'&&d.tableIdentity===sourceIdentity),
        offset=>lineAt(part.offset+w.end+open[0].length+offset));
      // A conditional ADD COLUMN can be skipped at runtime. Identify only the
      // column declared within this very clause; never infer historical binding.
      if(alter&&schema&&column&&/^add\s+column\s+if\s+not\s+exists\s+/i.test(part.text)&&!columnSource.issues.length){
        const declarations=columnSource.rows.filter(d=>d.kind==='declare'&&d.form==='add-column'&&
          d.tableIdentity===sourceIdentity&&d.column===column&&d.clauseIndex===clauseIndex&&d.conditional);
        if(declarations.length===1){
          const local=checkPredicateColumnReferences(predicate.slice(0,balanced.close),declarations,
            offset=>lineAt(part.offset+w.end+open[0].length+offset));
          if(local.reason===null&&local.references.length===1)
            evidence={...local,status:'same-conditional-add-column-source-witness'};
        }
      }
      // A local witness for unqualified CREATE does not establish a schema or
      // any identity shared with another statement, migration or bootstrap.
      if(create&&!schema&&column&&/^create\s+table\s+if\s+not\s+exists\s+/i.test(head[0])){
        const localSource=explicitColumnsInStatement(text,startLine,{unqualified:true});
        const declarations=localSource.rows.filter(d=>d.kind==='declare'&&d.form==='create-table'&&
          d.tableIdentity===table&&d.column===column&&d.conditional);
        if(!localSource.issues.length&&declarations.length===1&&declarations[0].clauseIndex===clauseIndex){
          const local=checkPredicateColumnReferences(predicate.slice(0,balanced.close),declarations,
            offset=>lineAt(part.offset+w.end+open[0].length+offset));
          if(local.reason===null&&local.references.length===1)
            evidence={...local,status:'unqualified-same-create-local-source-witness'};
        }
      }
      if(evidence.reason==='alter-history-not-proven'&&nearby&&sourceIdentity===nearby.sourceIdentity&&
        column===null&&name&&(!nearby.provenance.interveningNamedDrop||nearby.provenance.interveningNamedDrop.constraintName===name)){
        const local=checkPredicateColumnReferences(predicate.slice(0,balanced.close),nearby.columns,
          offset=>lineAt(part.offset+w.end+open[0].length+offset));
        if(local.reason===null&&local.references.length)
          evidence={...local,status:'nearby-conditional-add-source-witnesses',nearbyDeclaration:nearby.provenance};
      }
      predicateColumns.push({schema,table,sourceIdentity,clauseIndex,checkIndex:row.checkIndex,line:row.line,predicateDigest:row.predicateDigest,...evidence});
    }
  }
  return {rows,issues,predicateColumns};
}

// Narrow, same-file, nearby conditional ADD declarations only. Do not bind a
// historical CHECK to the live schema: IF NOT EXISTS may skip a declaration.
function nearbyCheckDeclaration(stmts,i,inventory,file,ordinal){
  if(i<1||inventory.issues.length||!inventory.rows.length)return null;
  const header=new RegExp('^alter\\s+table\\s+('+qid+')\\s+','i');
  const drop=new RegExp('^drop\\s+constraint\\s+if\\s+exists\\s+('+ident+')$','i');
  const check=new RegExp('^add\\s+constraint\\s+('+ident+')\\s+check\\s*\\(','i');
  const parse=stmt=>{
    const h=header.exec(stmt?.text??'');if(!h)return null;
    const parts=splitSqlParts(stmt.text.slice(h[0].length),h[0].length);
    return parts?{identity:h[1].toLowerCase(),parts}:null;
  };
  const target=parse(stmts[i]);if(!target)return null;
  const names=new Set(inventory.rows.map(r=>r.constraintName));
  if(names.size!==inventory.rows.length||inventory.rows.some(r=>r.kind!=='check-declaration'||r.form!=='alter-table'||
    r.column!==null||!r.constraintName||r.sourceIdentity!==target.identity))return null;
  if(target.parts.some((p,k)=>{
    const a=check.exec(p.text),d=drop.exec(p.text);
    return a?!inventory.rows.some(r=>r.clauseIndex===k&&r.constraintName===a[1].toLowerCase()):!d||!names.has(d[1].toLowerCase());
  }))return null;
  const point=j=>({path:file.path,blob:file.blob,sourceIdentity:target.identity,line:stmts[j].startLine,statementOrdinal:ordinal-(i-j)});
  let j=i-1,interveningNamedDrop=null;
  const prior=parse(stmts[j]);
  if(prior?.identity===target.identity&&prior.parts.length===1){
    const d=drop.exec(prior.parts[0].text);
    if(d&&names.has(d[1].toLowerCase())){
      interveningNamedDrop={...point(j),constraintName:d[1].toLowerCase()};j--;
    }
  }
  if(j<0)return null;
  const decl=parse(stmts[j]);
  if(decl?.identity!==target.identity||decl.parts.some(p=>!/^add\s+column\s+if\s+not\s+exists\s+/i.test(p.text)))return null;
  const columns=explicitColumnsInStatement(stmts[j].text,stmts[j].startLine);
  if(columns.issues.length||columns.shapeIssues.length||columns.rows.length!==decl.parts.length||
    columns.rows.some(d=>d.kind!=='declare'||d.form!=='add-column'||!d.conditional||d.tableIdentity!==target.identity)||
    new Set(columns.rows.map(d=>d.column)).size!==columns.rows.length)return null;
  return {sourceIdentity:target.identity,columns:columns.rows,provenance:{...point(j),historicalBinding:'not-verified',interveningNamedDrop}};
}

// Describe both endpoints independently without choosing between schemas or claiming live DDL.
export function describeForeignKeyEndpoint(identity,tableDeclarations,validEvidence) {
  if(typeof identity!=='string'||!new RegExp('^'+qid+'$','i').test(identity)||!Array.isArray(tableDeclarations))
    return {status:'invalid-identity-or-inventory',candidates:[]};
  const [schema,name]=identity.split('.');
  const defs=tableDeclarations.filter(t=>t.name===name);
  if(defs.some(t=>!validEvidence(t)))return {status:'invalid-definition-evidence',candidates:[]};
  const candidates=defs.map(t=>({schema:t.schema,name:t.name,path:t.path,blob:t.blob,line:t.line}));
  if(!defs.length)return {status:identity==='auth.users'?'qualified-auth-reference-no-local-definition':'no-standard-declaration',candidates};
  if(defs.length!==1)return {status:'multiple-standard-declarations',candidates};
  return {status:defs[0].schema===schema?'unique-qualified-declaration':'qualification-not-proven',candidates};
}

// Qualified explicit table-column declarations. This is not a database schema inspection.
const reservedTableParts=new Set(['constraint','foreign','primary','unique','check','exclude','like','index']);
// Digest exact comment-stripped SQL clause text, without exposing literals or claiming semantic equality.
const ddlShapeDigest=text=>createHash('sha256').update(text.trim(),'utf8').digest('hex');
export function explicitColumnsInStatement(text,startLine,{unqualified=false}={}){
  const tablePattern=unqualified?ident:qid;
  const create=new RegExp('^create\\s+table\\s+(?:if\\s+not\\s+exists\\s+)?('+tablePattern+')\\s*\\(','i').exec(text);
  const alter=new RegExp('^alter\\s+table\\s+(?:if\\s+exists\\s+)?(?:only\\s+)?('+tablePattern+')\\s+','i').exec(text);
  const head=create??alter;if(!head)return {rows:[],issues:[],shapeIssues:[]};
  const tableIdentity=head[1].toLowerCase();let parts=null;
  if(create){const after=text.slice(head[0].length),lex=lexSqlTopLevel(after);if(lex?.close>=0)parts=splitSqlParts(after.slice(0,lex.close),head[0].length);}
  else parts=splitSqlParts(text.slice(head[0].length),head[0].length);
  if(!parts)return {rows:[],issues:[{line:startLine,reason:'unsupported-table-list'}],shapeIssues:[]};
  const rows=[],issues=[],shapeIssues=[];
  for(const [clauseIndex,part] of parts.entries()){
    const line=startLine+(text.slice(0,part.offset).match(/\n/g)||[]).length;
    const evidence={tableIdentity,line,clauseIndex};
    if(create){
      const first=/^[a-z_][a-z0-9_]*/i.exec(part.text)?.[0].toLowerCase();if(first&&reservedTableParts.has(first))continue;
      const m=new RegExp('^('+ident+')\\s+([\\s\\S]+)$','i').exec(part.text);
      if(!m){issues.push({line,reason:'unsupported-column-declaration'});continue;}
      const column=m[1].toLowerCase();if(reservedTableParts.has(column))continue;
      if(!/^[a-z_][a-z0-9_]*(?:\s|\.|\(|\[|$)/i.test(m[2])){issues.push({line,reason:'unsupported-column-type'});continue;}
      rows.push({...evidence,column,kind:'declare',form:'create-table',conditional:/\bif\s+not\s+exists\b/i.test(head[0]),definitionDigest:ddlShapeDigest(m[2])});
    }else{
      const add=new RegExp('^add\\s+column\\s+(?:if\\s+not\\s+exists\\s+)?('+ident+')\\s+([\\s\\S]+)$','i').exec(part.text);
      const drop=new RegExp('^drop\\s+column\\s+(?:if\\s+exists\\s+)?('+ident+')(?:\\s+(?:cascade|restrict))?$','i').exec(part.text);
      const rename=new RegExp('^rename\\s+column\\s+('+ident+')\\s+to\\s+('+ident+')$','i').exec(part.text);
      if(add){if(!/^[a-z_][a-z0-9_]*(?:\s|\.|\(|\[|$)/i.test(add[2])){issues.push({line,reason:'unsupported-column-type'});continue;}rows.push({...evidence,column:add[1].toLowerCase(),kind:'declare',form:'add-column',conditional:/^add\s+column\s+if\s+not\s+exists\b/i.test(part.text),definitionDigest:ddlShapeDigest(add[2])});}
      else if(drop)rows.push({...evidence,column:drop[1].toLowerCase(),kind:'drop',form:'drop-column'});
      else if(rename){rows.push({...evidence,column:rename[1].toLowerCase(),kind:'drop',form:'rename-column'});rows.push({...evidence,column:rename[2].toLowerCase(),kind:'declare',form:'rename-column',renamedFrom:rename[1].toLowerCase()});}
      else if(/^alter\s+column\b/i.test(part.text)){
        const mut=new RegExp('^alter\\s+column\\s+('+ident+')\\s+([\\s\\S]+)$','i').exec(part.text);
        const clause=mut?.[2];
        const action=clause&&(/^set\s+default\s+\S/i.test(clause)?'set-default':/^drop\s+default\s*$/i.test(clause)?'drop-default':
          /^set\s+not\s+null\s*$/i.test(clause)?'set-not-null':/^drop\s+not\s+null\s*$/i.test(clause)?'drop-not-null':
          /^(?:(?:set\s+data\s+)?type)\s+\S/i.test(clause)?'change-type':null);
        if(action)rows.push({...evidence,column:mut[1].toLowerCase(),kind:'shape-mutation',form:'alter-column',action,definitionDigest:ddlShapeDigest(clause)});
        else shapeIssues.push({line,reason:'unsupported-explicit-column-shape-mutation'});
      }
      else if(/^(?:add|drop|rename)\s+column\b/i.test(part.text))issues.push({line,reason:'unsupported-column-alteration'});
    }
  }
  return {rows,issues,shapeIssues};
}

// Ordered explicit declaration and alteration fingerprints, not an applied schema.
export function explicitColumnShapeEvidence(history){
  if(!Array.isArray(history)||!history.length||history[0].kind!=='declare'||
    history.slice(1).some(e=>e.kind!=='shape-mutation')||history.some(e=>!e.path||!/^[a-f0-9]{40}$/.test(e.blob||'')||
      !Number.isSafeInteger(e.line)||e.line<1||!/^[a-f0-9]{64}$/.test(e.definitionDigest||'')))return null;
  const witnesses=history.map(e=>({path:e.path,blob:e.blob,line:e.line,kind:e.kind,form:e.form,origin:e.origin,
    definitionDigest:e.definitionDigest,...(typeof e.conditional==='boolean'?{conditional:e.conditional}:{}),...(e.action?{action:e.action}:{})}));
  const signature=ddlShapeDigest(JSON.stringify(witnesses.map(e=>[e.kind,e.form,e.origin,e.conditional??null,e.action??null,e.definitionDigest])));
  return {scope:'explicit-column-shape-ddl',databaseState:'not-verified',signature,witnesses};
}

// Column declarations from standard migrations and bootstrap are deliberately separate.
function buildExplicitColumnLineage(ordered,bootstrapFiles,orderComparable) {
  const groups=new Map(),rollback=[],bootstrap=[],bootstrapTables=[],issues=[],bootstrapIssues=[],unqualified=[],unqualifiedIssues=[],shapeIssues=[],unqualifiedShapeIssues=[];
  const files=[...ordered.map(f=>({...f,origin:f.rollback?'rollback':'standard-migration'})),
    ...bootstrapFiles.map(f=>({...f,origin:f.path.includes('/git-only-sql/')?'git-only-bootstrap':'empty-db-bootstrap'}))];
  for(const f of files){
    const isBootstrap=f.origin.endsWith('bootstrap'),dest=isBootstrap?bootstrapIssues:issues;
    if(typeof f.code!=='string'||! /^[a-f0-9]{40}$/.test(f.blob||'')){dest.push({path:f.path,origin:f.origin,reason:'unreadable-column-source'});continue;}
    const stmts=scanStatements(f.code);if(!stmts){dest.push({path:f.path,blob:f.blob,origin:f.origin,reason:'unterminated-sql-lexical-state'});continue;}
    for(const stmt of stmts){
      const ctx={path:f.path,blob:f.blob,origin:f.origin},r=explicitColumnsInStatement(stmt.text,stmt.startLine);
      if(isBootstrap){
        const tbl=/^create\s+table\s+(?:if\s+not\s+exists\s+)?([a-z_][a-z0-9_]*)\.([a-z_][a-z0-9_]*)\s*\(/i.exec(stmt.text);
        if(tbl)bootstrapTables.push({...ctx,tableIdentity:(tbl[1]+'.'+tbl[2]).toLowerCase(),name:tbl[2].toLowerCase(),line:stmt.startLine});
      }
      dest.push(...r.issues.map(x=>({...ctx,...x})));
      shapeIssues.push(...(r.shapeIssues||[]).map(x=>({...ctx,...x})));
      if(!isBootstrap&&!f.rollback){
        const u=explicitColumnsInStatement(stmt.text,stmt.startLine,{unqualified:true});
        unqualified.push(...u.rows.map(row=>({...ctx,...row,schema:null,qualification:'unqualified'})));
        unqualifiedIssues.push(...u.issues.map(x=>({...ctx,...x})));
        unqualifiedShapeIssues.push(...u.shapeIssues.map(x=>({...ctx,...x})));
      }
      for(const row of r.rows){
        const e={...ctx,...row};
        if(isBootstrap){bootstrap.push(e);continue;}
        if(f.rollback){rollback.push(e);continue;}
        const identity=row.tableIdentity+'.'+row.column;
        let g=groups.get(identity);
        if(!g){g={identity,tableIdentity:row.tableIdentity,column:row.column,history:[],candidates:[]};groups.set(identity,g);}
        g.history.push(e);
        if(row.kind==='drop')g.candidates=[];
        else if(row.kind==='declare')g.candidates.push(e);
      }
    }
  }
  const explicitOrderComparable=orderComparable&&!issues.some(e=>e.origin==='standard-migration');
  const shapeOrderComparable=explicitOrderComparable&&!shapeIssues.some(e=>e.origin==='standard-migration');
  const columns=[...groups.values()].sort((a,b)=>a.identity.localeCompare(b.identity)).map(g=>{
    const candidates=explicitOrderComparable?g.candidates:[];
    const latest=candidates.length===1?candidates[0]:null;
    const history=latest?g.history.slice(g.history.indexOf(latest)):[],shapeEvidence=shapeOrderComparable?explicitColumnShapeEvidence(history):null;
    return {identity:g.identity,tableIdentity:g.tableIdentity,column:g.column,history:g.history,
      latestExplicitDeclaration:latest,...(shapeEvidence?{shapeEvidence}:{}),
      reason:!explicitOrderComparable?'incomparable-migration-order':candidates.length>1?'multiple-explicit-declarations':candidates.length===0?'no-current-explicit-declaration':null};
  });
  return {scope:'explicit-qualified-column-ddl-history',databaseState:'not-verified',explicitOrderComparable,
    declarationCount:columns.reduce((n,g)=>n+g.history.filter(e=>e.kind==='declare').length,0),columns,
    shapeOrderComparable,shapeMutationCount:columns.reduce((n,g)=>n+g.history.filter(e=>e.kind==='shape-mutation').length,0),shapeIssues,
    rollback,bootstrap,bootstrapTables,issues,bootstrapIssues,unqualified,unqualifiedIssues,unqualifiedShapeIssues};
}

// Historical candidates for an ambiguous explicit table/column. A declaration is
// not a proof of schema resolution, migration application, or final database state.
export function columnDeclarationCandidates(ddl,table,column) {
  if(!ddl?.explicitOrderComparable||!name.test(table)||!name.test(column))return [];
  const byKey=new Map();
  const add=(e,qualification)=>{
    if(e.kind!=='declare'||!e.path||!/^[a-f0-9]{40}$/.test(e.blob||'')||!Number.isSafeInteger(e.line)||e.line<1||
      !Number.isSafeInteger(e.clauseIndex)||e.clauseIndex<0)return;
    const candidate={path:e.path,blob:e.blob,line:e.line,clauseIndex:e.clauseIndex,tableIdentity:e.tableIdentity,
      origin:e.origin,qualification,form:e.form,...(e.definitionDigest?{definitionDigest:e.definitionDigest}:{}),...(typeof e.conditional==='boolean'?{conditional:e.conditional}:{})};
    byKey.set(JSON.stringify(candidate),candidate);
  };
  for(const g of ddl.columns||[])if(g.column===column&&g.tableIdentity.split('.').at(-1)===table)
    for(const e of g.history||[])add(e,'qualified');
  for(const e of ddl.unqualified||[])if(e.tableIdentity===table&&e.column===column)add(e,'unqualified');
  for(const e of ddl.bootstrap||[])if(e.tableIdentity.split('.').at(-1)===table&&e.column===column)add(e,'qualified');
  return [...byKey.values()].sort((a,b)=>a.path.localeCompare(b.path)||a.line-b.line||a.clauseIndex-b.clauseIndex||a.tableIdentity.localeCompare(b.tableIdentity));
}

// Qualified, explicit top-level trigger DDL only. Never infer enabled/applied state or dynamic SQL.
export function parseTriggerDeclaration(text) {
  const drop=/^\s*drop\s+trigger\s+(?:if\s+exists\s+)?([a-z_][a-z0-9_]*)\s+on\s+([a-z_][a-z0-9_]*)\.([a-z_][a-z0-9_]*)(?:\s+(?:cascade|restrict))?\s*$/i.exec(text);
  if(drop){const [,name,schema,table]=drop.map(x=>x.toLowerCase());return {kind:'drop',identity:schema+'.'+table+'#'+name,tableIdentity:schema+'.'+table};}
  const create=/^\s*create\s+(or\s+replace\s+)?trigger\s+([a-z_][a-z0-9_]*)\s+(before|after|instead\s+of)\s+([\s\S]+?)\s+on\s+([a-z_][a-z0-9_]*)\.([a-z_][a-z0-9_]*)\s+for\s+each\s+(row|statement)\s+(?:(when\s*\(\s*(?:new|old)\.[a-z_][a-z0-9_]*\s*=\s*'(?:[^'\\]|'')*'\s*\))\s+)?execute\s+(?:function|procedure)\s+([a-z_][a-z0-9_]*)\.([a-z_][a-z0-9_]*)\s*\(\s*\)\s*$/i.exec(text);
  if(!create)return null;
  const [,replace,name,timing,rawEvents,schema,table,level,condition,fnSchema,fnName]=create;
  const events=[];
  for(const raw of rawEvents.trim().toLowerCase().split(/\s+or\s+/)){
    const m=/^(insert|delete|truncate|update)(?:\s+of\s+([a-z_][a-z0-9_]*(?:\s*,\s*[a-z_][a-z0-9_]*)*))?$/.exec(raw);
    if(!m||m[2]&&m[1]!=='update'||events.some(e=>e.event===m[1]))return null;
    const columns=m[2]?m[2].split(',').map(x=>x.trim()):[];
    if(new Set(columns).size!==columns.length)return null;
    events.push({event:m[1],columns});
  }
  if(!events.length||events.some(e=>e.event==='truncate')&&level.toLowerCase()!=='statement')return null;
  const tableIdentity=(schema+'.'+table).toLowerCase();
  return {kind:'create',identity:tableIdentity+'#'+name.toLowerCase(),tableIdentity,routineIdentity:(fnSchema+'.'+fnName+'()').toLowerCase(),
    timing:timing.toLowerCase().replace(/\s+/g,' '),level:level.toLowerCase(),conditionPresent:!!condition,replace:!!replace,events};
}

export function buildExplicitRoutineLineage(files, bootstrapFiles=[]) {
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
  let declarationCount=0,triggerDeclarationCount=0;
  const triggerGroups=new Map(),triggerIssues=[],triggerRollback=[],tableDeclarations=[],tableIssues=[];
  const fkDeclarations=[],fkDrops=[],fkIssues=[],fkRollback=[],fkHistories=new Map();
  const namedChecks=[],dropStatementOrdinals=new Map(),checkRows=[],checkIssues=[],checkPredicateRows=[];let statementOrdinal=0;
  for(const f of ordered) {
    const stmts=scanStatements(f.code);
    if(stmts===null){issues.push({path:f.path,rollback:f.rollback,reason:'unterminated-sql-lexical-state'});continue;}
    for(const [stmtIndex,stmt] of stmts.entries()) {
      statementOrdinal++;
      const t=stmt.text.trim(),e={path:f.path,blob:f.blob,line:stmt.startLine};
      if(/^(?:copy\b|set\s+(?:local\s+|session\s+)?standard_conforming_strings\b)/i.test(t)){
        issues.push({...e,rollback:f.rollback,reason:'unsupported-sql-lexical-context'});continue;
      }
      if(!f.rollback&&/^create\s+(?:(?:temporary|temp|unlogged)\s+)?table\b/i.test(t)){
        const tab=/^create\s+(?:(?:temporary|temp|unlogged)\s+)?table\s+(?:if\s+not\s+exists\s+)?(?:([a-z_][a-z0-9_]*)\.)?([a-z_][a-z0-9_]*)\s*\(/i.exec(t);
        if(!tab)tableIssues.push({...e,reason:'unsupported-table-declaration'});
        else tableDeclarations.push({...e,schema:tab[1]?.toLowerCase()??null,name:tab[2].toLowerCase()});
      }
      if(!f.rollback){
        let check=explicitCheckInventoryInStatement(t,stmt.startLine);
        if(check.predicateColumns?.some(r=>r.reason==='alter-history-not-proven')){
          const nearby=nearbyCheckDeclaration(stmts,stmtIndex,check,f,statementOrdinal);
          if(nearby)check=explicitCheckInventoryInStatement(t,stmt.startLine,nearby);
        }
        for(const row of check.rows)checkRows.push({path:f.path,blob:f.blob,...row,statementOrdinal});
        for(const row of check.predicateColumns??[])checkPredicateRows.push({path:f.path,blob:f.blob,...row,statementOrdinal});
        for(const issue of check.issues)checkIssues.push({path:f.path,blob:f.blob,...issue,statementOrdinal});
      }
      if(/^(?:create\s+table|alter\s+table)\b/i.test(t)){
        const fk=explicitForeignKeysInStatement(t,stmt.startLine);
        if(!f.rollback)for(const check of explicitNamedChecksInStatement(t,stmt.startLine))namedChecks.push({path:f.path,blob:f.blob,...check,statementOrdinal});
        for(const issue of fk.issues)fkIssues.push({path:f.path,blob:f.blob,rollback:f.rollback,...issue});
        // Process by exact clause order inside a statement. Never infer generated names.
        const items=[...fk.declarations.map(x=>({...x,kind:'declaration'})),...fk.drops.map(x=>({...x,kind:'drop'}))]
          .sort((a,b)=>a.line-b.line||(a.clauseIndex??0)-(b.clauseIndex??0));
        for(const item of items){
          const ref={path:f.path,blob:f.blob,...item};
          if(f.rollback){fkRollback.push(ref);continue;}
          if(item.kind==='declaration')fkDeclarations.push(ref);else {fkDrops.push(ref);dropStatementOrdinals.set(ref,statementOrdinal);}
          if(!item.constraintName)continue;
          const key=item.sourceIdentity+'#'+item.constraintName;
          let g=fkHistories.get(key);if(!g){g={identity:key,history:[],latestExplicitDeclaration:null};fkHistories.set(key,g);}
          g.history.push(ref);
          if(item.kind==='declaration'){
            if(g.latestExplicitDeclaration)fkIssues.push({path:f.path,blob:f.blob,line:item.line,reason:'duplicate-named-fk-declaration'});
            g.latestExplicitDeclaration=ref;
          }else g.latestExplicitDeclaration=null;
        }
      }
      if(/^(?:create\s+(?:or\s+replace\s+)?(?:constraint\s+)?|alter\s+|drop\s+)trigger\b/i.test(t)){
        const tr=parseTriggerDeclaration(t);
        if(!tr){triggerIssues.push({...e,rollback:f.rollback,reason:'unsupported-trigger-statement'});continue;}
        const item={...tr,...e};
        if(f.rollback){triggerRollback.push(item);continue;}
        if(tr.kind==='create')triggerDeclarationCount++;
        let g=triggerGroups.get(tr.identity);
        if(!g){g={identity:tr.identity,tableIdentity:tr.tableIdentity,history:[],latestExplicitDeclaration:null};triggerGroups.set(tr.identity,g);}
        g.history.push(item);
        if(tr.kind==='create'){
          if(g.latestExplicitDeclaration&&!tr.replace)triggerIssues.push({...e,reason:'duplicate-trigger-declaration-without-replace'});
          g.latestExplicitDeclaration=item;
        }else g.latestExplicitDeclaration=null;
        continue;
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
  const triggerOrderComparable=explicitOrderComparable&&!triggerIssues.some(x=>!x.rollback);
  const triggers=[...triggerGroups.values()].sort((a,b)=>a.identity.localeCompare(b.identity)).map(g=>({...g,latestExplicitDeclaration:triggerOrderComparable?g.latestExplicitDeclaration:null}));
  const triggerLineage={scope:'explicit-top-level-trigger-ddl-only',databaseState:'not-verified',explicitOrderComparable:triggerOrderComparable,
    declarationCount:triggerDeclarationCount,triggers,rollback:triggerRollback,issues:triggerIssues,
    tableDeclarations:tableDeclarations.filter(t=>triggers.some(g=>g.tableIdentity.split('.')[1]===t.name)),tableIssues};
  const fkOrderComparable=explicitOrderComparable&&!fkIssues.some(x=>!x.rollback);
  const named=[...fkHistories.values()].filter(g=>g.history.some(x=>x.kind==='declaration')).sort((a,b)=>a.identity.localeCompare(b.identity))
    .map(g=>({...g,latestExplicitDeclaration:fkOrderComparable?g.latestExplicitDeclaration:null}));
  const knownNames=new Set(named.map(g=>g.identity));
  const unmatchedConstraintDrops=fkDrops.filter(x=>!knownNames.has(x.sourceIdentity+'#'+x.constraintName));
  const checkDropEvidence={scope:'explicit-qualified-named-check-witnesses-only',databaseState:'not-verified',
    status:fkOrderComparable?'source-witnesses-only':'unavailable',complete:false,rows:[]};
  if(fkOrderComparable) for(const d of unmatchedConstraintDrops){
    const ordinal=dropStatementOrdinals.get(d);
    const matches=namedChecks.filter(c=>c.sourceIdentity===d.sourceIdentity&&c.constraintName===d.constraintName);
    const before=c=>c.statementOrdinal<ordinal||c.statementOrdinal===ordinal&&c.clauseIndex<d.clauseIndex;
    const after=c=>c.statementOrdinal>ordinal||c.statementOrdinal===ordinal&&c.clauseIndex>d.clauseIndex;
    checkDropEvidence.rows.push({...d,statementOrdinal:ordinal,priorCheckDeclarations:matches.filter(before),
      subsequentCheckDeclarations:matches.filter(after),droppedConstraintType:'not-verified'});
  }
  const foreignKeyLineage={scope:'explicit-top-level-fk-history-only',databaseState:'not-verified',explicitOrderComparable:fkOrderComparable,
    declarations:fkDeclarations,named,unnamedDeclarationCount:fkDeclarations.filter(x=>!x.constraintName).length,
    unmatchedConstraintDrops,checkDropEvidence,rollback:fkRollback,issues:fkIssues,
    tableDeclarations,tableIssues};
  const checkInventory={scope:'explicit-active-migration-check-declarations-and-validate-operations-only',databaseState:'not-verified',
    coverageComplete:false,status:explicitOrderComparable&&!checkIssues.length?'source-witnesses-only':'partial-source-witnesses',
    rows:checkRows,issues:checkIssues,predicateColumnEvidence:{scope:REVIEWED_CHECK_SCOPE,databaseState:'not-verified',coverageComplete:false,
       status:explicitOrderComparable&&!checkIssues.length?'source-witnesses-only':'partial-source-witnesses',rows:checkPredicateRows}};
  const columnLineage=buildExplicitColumnLineage(ordered,bootstrapFiles,explicitOrderComparable);
  if(explicitOrderComparable&&!checkIssues.length&&columnLineage.explicitOrderComparable){
    attachReviewedCheckCandidates({ordered,opaque,checkRows,checkPredicateRows,columnLineage,
      parsers:{scanStatements,explicitColumnsInStatement,explicitCheckInventoryInStatement,splitSqlParts,lexSqlTopLevel,checkPredicateColumnReferences}});
  }
  const reviewedRows=checkPredicateRows.filter(r=>r.historicalSourceCandidates);
  checkInventory.predicateColumnEvidence.reviewedHistoricalCandidates=reviewedRows.length;
  checkInventory.predicateColumnEvidence.reviewedHistoricalReferences=reviewedRows.reduce((n,r)=>n+r.historicalSourceCandidates.references.length,0);
  const rlsLineage=buildExplicitRlsInventory([...files.map(f=>({...f,origin:f.path.includes('/rollback/')?'rollback':'standard-migration'})),
    ...bootstrapFiles.map(f=>({...f,origin:f.path.includes('/git-only-sql/')?'git-only-bootstrap':'empty-db-bootstrap'}))]);
  return {scope:'explicit-top-level-only',databaseState:'not-verified',explicitOrderComparable,triggerLineage,foreignKeyLineage,columnLineage,rlsLineage,checkInventory,activeMigrations:files.filter(f=>/^supabase\/migrations\/[^/]+\.sql$/.test(f.path)).length,readableActiveMigrations:ordered.filter(f=>!f.rollback).length,declarationCount,routines,rollback,opaqueStatements:opaque,issues};
}

const rlsTable='(?:('+ident+')\\.)?('+ident+')',rlsDigest=t=>createHash('sha256').update(t.trim(),'utf8').digest('hex');
const rlsQualified=(schema,name)=>({schema:schema?.toLowerCase()??null,table:name.toLowerCase(),tableIdentity:schema?schema.toLowerCase()+'.'+name.toLowerCase():null});
export function parseExplicitRls(text){
  const t=text.trim();
  const flag=new RegExp('^alter\\s+table\\s+(?:if\\s+exists\\s+)?(?:only\\s+)?'+rlsTable+'\\s+(enable|disable|force|no\\s+force)\\s+row\\s+level\\s+security$','i').exec(t);
  if(flag)return {...rlsQualified(flag[1],flag[2]),kind:'rls-mode',action:flag[3].toLowerCase().replace(/\s+/g,'-'),statementDigest:rlsDigest(t)};
  const drop=new RegExp('^drop\\s+policy\\s+(if\\s+exists\\s+)?('+ident+')\\s+on\\s+'+rlsTable+'(?:\\s+(cascade|restrict))?$','i').exec(t);
  if(drop)return {...rlsQualified(drop[3],drop[4]),kind:'policy-drop',name:drop[2].toLowerCase(),conditional:!!drop[1],statementDigest:rlsDigest(t)};
  const create=new RegExp('^create\\s+policy\\s+('+ident+')\\s+on\\s+'+rlsTable+'(?:\\s+([\\s\\S]*))?$','i').exec(t);
  if(create){
    const tail=create[4]??'';
    // Only the leading optional policy modifiers: do not infer keywords inside expressions.
    const cmd=/^\s*(?:as\s+(?:permissive|restrictive)\s+)?for\s+(all|select|insert|update|delete)(?=\s|$)/i.exec(tail);
    return {...rlsQualified(create[2],create[3]),kind:'policy-create',name:create[1].toLowerCase(),explicitCommand:cmd?.[1].toLowerCase()??null,statementDigest:rlsDigest(t)};
  }
  const alter=new RegExp('^alter\\s+policy\\s+('+ident+')\\s+on\\s+'+rlsTable+'\\s+([\\s\\S]+)$','i').exec(t);
  if(alter){const rename=new RegExp('^rename\\s+to\\s+('+ident+')$','i').exec(alter[4]);return {...rlsQualified(alter[2],alter[3]),kind:rename?'policy-rename':'policy-alter',name:alter[1].toLowerCase(),...(rename?{newName:rename[1].toLowerCase()}:{}),statementDigest:rlsDigest(t)};}
  if(/^(?:create|alter|drop)\s+policy\b/i.test(t)||/^alter\s+table\b[\s\S]*\brow\s+level\s+security\b/i.test(t))return {kind:'unsupported-explicit-rls',statementDigest:rlsDigest(t)};
  if(/^(?:do\b|create\s+(?:or\s+replace\s+)?function\b)/i.test(t)&&/\b(?:(?:create|alter|drop)\s+policy|row\s+level\s+security)\b/i.test(t))return {kind:'opaque-rls-mention',statementDigest:rlsDigest(t)};
  return null;
}
// A deliberately narrow source-only expansion. No SQL evaluation or inferred applied state.
export function parseFiniteRlsBlock(stmt){
  const source=stmt.text;
  if(typeof source!=='string'||source.length>64*1024)return null;
  const block=/^do\s+\$\$\s*declare\s+([a-z_][a-z0-9_]*)\s+text\s*;\s*begin\s+foreach\s+\1\s+in\s+array\s+array\s*\[((?:\s*'[a-z_][a-z0-9_]*'\s*,)*\s*'[a-z_][a-z0-9_]*'\s*)\]\s*loop\s*([\s\S]*?)\s*end\s+loop\s*;\s*end\s*;?\s*\$\$$/id.exec(source);
  if(!block)return null;
  const lineAt=offset=>stmt.startLine+source.slice(0,offset).split('\n').length-1;
  const literals=[...block[2].matchAll(/'([^']+)'/g)].map((m,i)=>({name:m[1],ordinal:i,line:lineAt(block.indices[2][0]+m.index)}));
  // %I quotes identifiers; never lowercase a quoted literal or infer a computed name.
  if(!literals.length||literals.length>100||literals.some(e=>!/^[a-z_][a-z0-9_]*$/.test(e.name))||new Set(literals.map(e=>e.name)).size!==literals.length)return null;
  let rest=block[3],offset=block.indices[3][0];const templates=[];
  const exec=new RegExp("^\\s*execute\\s+format\\s*\\(\\s*'([^']+)'\\s*,\\s*"+block[1]+"\\s*\\)\\s*;",'i');
  const privilege=/^(grant)\s+(select|insert|update|delete)(?:\s*,\s*(?:select|insert|update|delete))*\s+on\s+public\.%I\s+to\s+(?:authenticated|service_role)$/i;
  const revoke=/^revoke\s+(?:all|(?:select|insert|update|delete)(?:\s*,\s*(?:select|insert|update|delete))*)\s+on\s+public\.%I\s+from\s+(?:anon|authenticated)(?:\s*,\s*(?:anon|authenticated))*$/i;
  // Policy expressions are restricted to the literal tenant-access form used in these migrations.
  const policy=/^create\s+policy\s+[a-z_][a-z0-9_]*\s+on\s+public\.%I\s+for\s+(?:all|select)\s+to\s+authenticated\s+using\s*\(public\.fornexa_has_tenant_access\(tenant_id\)\)(?:\s+with\s+check\s*\(public\.fornexa_has_tenant_access\(tenant_id\)\))?$/i;
  const mode=/^alter\s+table\s+public\.%I\s+(?:enable|disable|force|no\s+force)\s+row\s+level\s+security$/i;
  const drop=/^drop\s+policy(?:\s+if\s+exists)?\s+[a-z_][a-z0-9_]*\s+on\s+public\.%I$/i;
  while(rest.trim()){
    const m=exec.exec(rest);if(!m||templates.length>=20)return null;
    const t=m[1];if((t.match(/%/g)||[]).length!==1||!t.includes('public.%I')||/[;\\]/.test(t))return null;
    const kind=mode.test(t)||drop.test(t)||policy.test(t)?'rls':privilege.test(t)||revoke.test(t)?'privilege':null;
    if(!kind)return null;
    if(kind==='rls'&&!['rls-mode','policy-create','policy-drop'].includes(parseExplicitRls(t.replace('%I','ace_probe'))?.kind))return null;
    templates.push({kind,text:t,line:lineAt(offset+m[0].indexOf("'")),ordinal:templates.length});
    offset+=m[0].length;rest=rest.slice(m[0].length);
  }
  if(!templates.length||!templates.some(t=>t.kind==='rls'))return null;
  return literals.flatMap(table=>templates.map(t=>({tableIdentity:'public.'+table.name,tableLine:table.line,tableOrdinal:table.ordinal,templateLine:t.line,templateOrdinal:t.ordinal,kind:t.kind,statementDigest:rlsDigest(t.text.replace('%I',table.name))})));
}

// Keep the expanded source separate from top-level and opaque ledgers. Every
// expanded operation has a stable within-block sequence, including same-line entries.
export function compareFiniteRlsInventory(base,head,diffPaths){
  const validPoint=e=>e&&typeof e.path==='string'&&/^[a-f0-9]{40}$/.test(e.blob||'')&&Number.isSafeInteger(e.line)&&e.line>0&&typeof e.origin==='string';
  const valid=x=>x&&Array.isArray(x.expanded)&&Array.isArray(x.unexpanded)&&Array.isArray(x.issues)&&!x.issues.length&&x.expanded.every(e=>validPoint(e)&&/^public\.[a-z_][a-z0-9_]*$/.test(e.tableIdentity||'')&&['rls','privilege'].includes(e.kind)&&/^[a-f0-9]{64}$/.test(e.statementDigest||'')&&[e.tableLine,e.templateLine].every(n=>Number.isSafeInteger(n)&&n>=e.line)&&[e.blockOrdinal,e.tableOrdinal,e.templateOrdinal].every(n=>Number.isSafeInteger(n)&&n>=0))&&x.unexpanded.every(validPoint);
  if(!valid(base)||!valid(head))return {status:'incomparable',reason:'invalid-or-missing-finite-rls-ledger',contracts:[]};
  const affected=new Set(diffPaths);
  if([...base.unexpanded,...head.unexpanded].some(e=>affected.has(e.path)))return {status:'incomparable',reason:'changed-path-has-unexpanded-rls-block',contracts:[]};
  const key=e=>JSON.stringify([e.origin,e.path]);
  const group=rows=>{const m=new Map();for(const e of rows){const k=key(e);if(!m.has(k))m.set(k,[]);m.get(k).push(e);}return m;};
  const sorted=rows=>[...rows].sort((a,b)=>a.blockOrdinal-b.blockOrdinal||a.tableOrdinal-b.tableOrdinal||a.templateOrdinal-b.templateOrdinal);
  const signature=rows=>JSON.stringify(sorted(rows).map(e=>[e.blockOrdinal,e.tableOrdinal,e.templateOrdinal,e.tableIdentity,e.kind,e.statementDigest]));
  const b=group(base.expanded),h=group(head.expanded),contracts=[];
  for(const k of [...new Set([...b.keys(),...h.keys()])].sort()){
    const old=b.get(k)||[],next=h.get(k)||[],[,path]=JSON.parse(k);
    if(!affected.has(path)||signature(old)===signature(next))continue;
    const counts=rows=>({rls:rows.filter(e=>e.kind==='rls').length,privilege:rows.filter(e=>e.kind==='privilege').length});
    const before=counts(old),after=counts(next);
    // Multiset loss/addition captures actual removed or edited operations, not just net counts.
    const multiset=rows=>{const m=new Map();for(const e of rows){const k=JSON.stringify([e.tableIdentity,e.kind,e.statementDigest]);m.set(k,(m.get(k)||0)+1);}return m;};
    const bm=multiset(old),hm=multiset(next),lost=Math.max(0,[...bm].reduce((n,[k,v])=>n+Math.max(0,v-(hm.get(k)||0)),0)),added=Math.max(0,[...hm].reduce((n,[k,v])=>n+Math.max(0,v-(bm.get(k)||0)),0));
    contracts.push({identity:JSON.parse(k),changedEvidence:[path],baseCount:old.length,headCount:next.length,lostDeclarations:lost,newDeclarations:added,fingerprintChanged:true,baseCounts:before,headCounts:after,baseEvidence:sorted(old),headEvidence:sorted(next)});
  }
  return {status:'comparable',reason:null,contracts};
}

// Literal top-level ACL witnesses only. No expansion of schema-wide grants or
// inference of effective privileges, inherited roles or applied migrations.
export function parseExplicitPrivilege(source){
  const t=source.trim();if(!/^(?:grant|revoke)\b/i.test(t))return null;
  const fail={kind:'unsupported-explicit-privilege',statementDigest:rlsDigest(t)};
  const m=/^(grant|revoke)\s+([\s\S]+?)\s+on\s+([\s\S]+?)\s+(to|from)\s+([\s\S]+)$/i.exec(t);
  if(!m)return fail;
  const action=m[1].toLowerCase();if(m[4].toLowerCase()!==(action==='grant'?'to':'from'))return fail;
  const roles=m[5].split(',').map(r=>r.trim().toLowerCase());
  if(!roles.length||roles.some(r=>!['public','anon','authenticated','service_role'].includes(r))||new Set(roles).size!==roles.length)return fail;
  const body=m[3].trim(),prefix=/^(all\s+tables\s+in\s+schema|function|sequence|schema|table)\s+/i.exec(body);
  const kind=prefix?prefix[1].toLowerCase().replace(/\s+/g,' '):'table';
  const targetKind=kind==='table'?'relation':kind==='all tables in schema'?'schema-all-tables':kind;
  const rawTargets=splitArguments(prefix?body.slice(prefix[0].length):body);if(!rawTargets?.length)return fail;
  const targets=[];
  for(const raw of rawTargets){
    const value=raw.trim();
    if(targetKind==='function'){
      const x=new RegExp('^('+qid+')\\s*\\(([\\s\\S]*)\\)$','i').exec(value);if(!x)return fail;
      const args=splitArguments(x[2]),signature=args?.map(a=>argumentType(a,false));if(!signature||signature.some(x=>x===null))return fail;
      targets.push({identity:x[1].toLowerCase()+'('+signature.join(',')+')',signature});
    }else{
      if(!new RegExp('^'+(['schema','schema-all-tables'].includes(targetKind)?ident:qid)+'$','i').test(value))return fail;
      targets.push({identity:value.toLowerCase()});
    }
  }
  if(new Set(targets.map(e=>e.identity)).size!==targets.length)return fail;
  const rawPrivileges=splitArguments(m[2]);if(!rawPrivileges?.length)return fail;
  const privileges=[];
  const allowed={function:['all','execute'],schema:['all','usage','create'],'schema-all-tables':['all','select','insert','update','delete','truncate','references','trigger'],sequence:['all','usage','select','update'],relation:['all','select','insert','update','delete','truncate','references','trigger']}[targetKind];
  for(const raw of rawPrivileges){
    const x=/^(all(?:\s+privileges)?|[a-z_]+)(?:\s*\(([\s\S]+)\))?$/i.exec(raw.trim());if(!x)return fail;
    const privilege=x[1].toLowerCase().replace(/\s+privileges$/,'');if(!allowed.includes(privilege))return fail;
    let columns=[];
    if(x[2]!==undefined){if(targetKind!=='relation'||!['select','insert','update','references'].includes(privilege))return fail;columns=x[2].split(',').map(c=>c.trim().toLowerCase());if(!columns.length||columns.some(c=>!new RegExp('^'+ident+'$','i').test(c))||new Set(columns).size!==columns.length)return fail;}
    privileges.push({privilege,columns});
  }
  if(new Set(privileges.map(p=>p.privilege)).size!==privileges.length||privileges.some(p=>p.privilege==='all')&&privileges.length!==1)return fail;
  return {kind:'explicit-privilege',action,targetKind,roles,privileges,targets,statementDigest:rlsDigest(t)};
}
// The only supported conditional grammar is a role-existence guard with a
// fully literal body of ACL statements. Never evaluate pg_roles or EXECUTE SQL.
export function parseConditionalPrivilegeBlock(stmt){
  const source=stmt.text;if(typeof source!=='string'||source.length>64*1024)return null;
  const m=/^do\s+\$\$\s*begin\s+if\s+exists\s*\(\s*select\s+1\s+from\s+pg_roles\s+where\s+rolname\s*=\s*'([^']+)'\s*\)\s+then\s*([\s\S]*?)\s*end\s+if\s*;\s*end\s*;?\s*\$\$$/id.exec(source);
  if(!m||m[1]!=='service_role')return null;
  let body=m[2],offset=m.indices[2][0];const rows=[];
  const lineAt=at=>stmt.startLine+source.slice(0,at).split('\n').length-1;
  while(body.trim()){
    const literal=/^\s*execute\s+'([^'\\;]+)'\s*;/i.exec(body);
    const direct=/^\s*((?:grant|revoke)\s+[^;'\\]+)\s*;/i.exec(body);
    const match=literal||direct;if(!match||rows.length>=16)return null;
    const r=parseExplicitPrivilege(match[1]);if(r?.kind!=='explicit-privilege'||r.roles.length!==1||r.roles[0]!==m[1])return null;
    rows.push({...r,condition:{kind:'role-exists-source',role:m[1]},executionForm:literal?'literal-execute':'direct',operationLine:lineAt(offset+match[0].indexOf(match[1])),operationOrdinal:rows.length});
    body=body.slice(match[0].length);offset+=match[0].length;
  }
  return rows.length?rows:null;
}
// Two exact reviewed source fingerprints, not broad exclusions of keywords.
// A changed statement loses the classification and remains unresolved until reviewed.
const reviewedNonDdlPrivilegeMentions=new Map([
  ['supabase/migrations/20261014094551_muelles_v1_portal.sql|996dbe8b84b794daee05d7a32c7257f4efb8a808bf7d7c4a69d60764e19aac81','business-audit-event-label'],
  ['supabase/migrations/20261208120000_wms_e2_replenishment_atomic.sql|9c354ecf2dd6d8771aa806c8805199187667adf78e008ca991a13a56f053862c','privilege-postcheck-comment']
]);

export function buildExplicitPrivilegeInventory(files){
  const declarations=[],opaque=[],issues=[],conditional=[],classifications=[];
  for(const f of [...files].sort((a,b)=>a.path.localeCompare(b.path))){
    if(!/^[a-f0-9]{40}$/.test(f.blob)||typeof f.code!=='string'){issues.push({path:f.path,reason:'unreadable-source'});continue;}
    const statements=scanStatements(f.code);if(!statements){issues.push({path:f.path,blob:f.blob,reason:'unterminated-sql-lexical-state'});continue;}
    for(const stmt of statements){const at={path:f.path,blob:f.blob,line:stmt.startLine,origin:f.origin};const r=parseExplicitPrivilege(stmt.text);
      if(r){if(r.kind==='explicit-privilege')declarations.push({...at,...r});else issues.push({...at,...r});}
      else if(/^(?:do\b|create\s+(?:or\s+replace\s+)?function\b)/i.test(stmt.text)&&/\b(?:grant|revoke)\b/i.test(stmt.text)){
        const digest=rlsDigest(stmt.text),witness={...at,kind:'unclassified-privilege-mention',statementDigest:digest};opaque.push(witness);
        const rows=parseConditionalPrivilegeBlock(stmt),finite=parseFiniteRlsBlock(stmt)?.filter(e=>e.kind==='privilege')??[],nonDdl=reviewedNonDdlPrivilegeMentions.get(f.path+'|'+digest);
        if(rows){conditional.push(...rows.map(row=>({...at,...row,blockDigest:digest})));classifications.push({...witness,classification:'conditional-source',operationCount:rows.length});}
        else if(finite.length)classifications.push({...witness,classification:'finite-source-already-indexed',operationCount:finite.length});
        else if(nonDdl)classifications.push({...witness,classification:'reviewed-non-ddl-mention',reason:nonDdl,operationCount:0});
        else classifications.push({...witness,classification:'unresolved',operationCount:0});
      }
    }
  }
  return {scope:'explicit-top-level-privilege-witnesses',databaseState:'not-verified',declarations,opaque,issues,conditional,classifications};
}
export function compareExplicitPrivilegeInventory(base,head,diffPaths){
  const point=e=>e&&typeof e.path==='string'&&/^[a-f0-9]{40}$/.test(e.blob||'')&&Number.isSafeInteger(e.line)&&e.line>0&&typeof e.origin==='string'&&/^[a-f0-9]{64}$/.test(e.statementDigest||'');
  const valid=x=>x?.scope==='explicit-top-level-privilege-witnesses'&&x.databaseState==='not-verified'&&Array.isArray(x.declarations)&&Array.isArray(x.opaque)&&Array.isArray(x.issues)&&!x.issues.length&&x.declarations.every(e=>point(e)&&e.kind==='explicit-privilege'&&['grant','revoke'].includes(e.action)&&['relation','function','schema','schema-all-tables','sequence'].includes(e.targetKind)&&Array.isArray(e.roles)&&e.roles.length>0&&Array.isArray(e.privileges)&&e.privileges.length>0&&Array.isArray(e.targets)&&e.targets.length>0&&e.targets.every(t=>typeof t.identity==='string'&&t.identity.length>0))&&x.opaque.every(point);
  if(!valid(base)||!valid(head))return {status:'incomparable',reason:'invalid-or-incomplete-explicit-privilege-inventory',contracts:[],opaqueChanges:[]};
  const affected=new Set(diffPaths);
  const group=(rows,expand)=>{const m=new Map();for(const e of rows){const xs=expand?e.targets.map(t=>({...e,target:t})): [e];for(const x of xs){const k=JSON.stringify(expand?[x.origin,x.targetKind,x.target.identity]:[x.origin,x.path]);if(!m.has(k))m.set(k,[]);m.get(k).push(x);}}return m;};
  const sequence=(rows,expand)=>JSON.stringify([...rows].sort((a,b)=>a.path.localeCompare(b.path)||a.line-b.line||(a.operationOrdinal??0)-(b.operationOrdinal??0)).map(e=>expand?[e.action,e.roles,e.privileges,e.condition??null,e.executionForm??null]:[e.statementDigest,e.classification??null,e.reason??null,e.operationCount??null]));
  const compare=(expand,left=expand?base.declarations:base.opaque,right=expand?head.declarations:head.opaque)=>{const b=group(left,expand),h=group(right,expand),out=[];
    for(const k of [...new Set([...b.keys(),...h.keys()])].sort()){const old=b.get(k)||[],next=h.get(k)||[],changed=[...new Set([...old,...next].map(e=>e.path))].filter(p=>affected.has(p)).sort();if(!changed.length||sequence(old,expand)===sequence(next,expand))continue;
      out.push({identity:JSON.parse(k),changedEvidence:changed,baseCount:old.length,headCount:next.length,lostDeclarations:Math.max(0,old.length-next.length),newDeclarations:Math.max(0,next.length-old.length),fingerprintChanged:old.length>0&&next.length>0,baseEvidence:old,headEvidence:next});}
    return out;};
  const conditionalValid=x=>Array.isArray(x.conditional)&&Array.isArray(x.classifications)&&x.classifications.length===x.opaque.length&&x.conditional.every(e=>point(e)&&e.condition?.kind==='role-exists-source'&&e.condition.role==='service_role'&&['literal-execute','direct'].includes(e.executionForm)&&Number.isSafeInteger(e.operationLine)&&e.operationLine>=e.line&&Number.isSafeInteger(e.operationOrdinal)&&e.operationOrdinal>=0&&/^[a-f0-9]{64}$/.test(e.blockDigest||'')&&Array.isArray(e.targets)&&e.targets.length)&&x.classifications.every(e=>point(e)&&['conditional-source','finite-source-already-indexed','reviewed-non-ddl-mention','unresolved'].includes(e.classification));
  const conditionalComparable=conditionalValid(base)&&conditionalValid(head)&&![...base.classifications,...head.classifications].some(e=>e.classification==='unresolved'&&affected.has(e.path));
  return {status:'comparable',reason:null,contracts:compare(true),opaqueChanges:compare(false),conditional:{status:conditionalComparable?'comparable':'incomparable',reason:conditionalComparable?null:'invalid-or-unresolved-conditional-privilege-evidence',contracts:conditionalComparable?compare(true,base.conditional,head.conditional):[],classificationChanges:conditionalValid(base)&&conditionalValid(head)?compare(false,base.classifications,head.classifications):[]}};
}

export function buildExplicitRlsInventory(files){
  const declarations=[],opaque=[],issues=[],expanded=[],unexpanded=[];
  for(const f of [...files].sort((a,b)=>a.path.localeCompare(b.path))){if(!/^[a-f0-9]{40}$/.test(f.blob)||typeof f.code!=='string'){issues.push({path:f.path,reason:'unreadable-source'});continue;}
    const statements=scanStatements(f.code);if(!statements){issues.push({path:f.path,blob:f.blob,reason:'unterminated-sql-lexical-state'});continue;}
    let blockOrdinal=0;
    for(const stmt of statements){const r=parseExplicitRls(stmt.text);if(!r)continue;const e={path:f.path,blob:f.blob,line:stmt.startLine,origin:f.origin,...r};
      if(r.kind==='opaque-rls-mention'){opaque.push(e);const rows=parseFiniteRlsBlock(stmt);if(rows)expanded.push(...rows.map(row=>({...e,...row,blockOrdinal})));else unexpanded.push({...e,blockOrdinal});blockOrdinal++;}
      else if(r.kind==='unsupported-explicit-rls')issues.push(e);else declarations.push(e);}
  }
  return {scope:'explicit-rls-ddl-witnesses',databaseState:'not-verified',declarations,opaque,issues,finite:{expanded,unexpanded,issues},privileges:buildExplicitPrivilegeInventory(files)};
}

// Compare exact static witnesses only, not active policy state or SQL execution.
export function compareExplicitRlsInventory(base,head,diffPaths){
  const validPoint=e=>e&&typeof e.path==='string'&&/^[a-f0-9]{40}$/.test(e.blob||'')&&Number.isSafeInteger(e.line)&&e.line>0&&typeof e.origin==='string';
  const validDigest=e=>/^[a-f0-9]{64}$/.test(e.statementDigest||'');
  const valid=x=>x?.scope==='explicit-rls-ddl-witnesses'&&x.databaseState==='not-verified'&&Array.isArray(x.declarations)&&Array.isArray(x.opaque)&&Array.isArray(x.issues)&&!x.issues.length&&
    x.declarations.every(e=>validPoint(e)&&validDigest(e)&&['rls-mode','policy-create','policy-drop','policy-alter','policy-rename'].includes(e.kind)&&
      /^[a-z_][a-z0-9_]*$/.test(e.table||'')&&(e.schema===null?e.tableIdentity===null:/^[a-z_][a-z0-9_]*$/.test(e.schema||'')&&e.tableIdentity===e.schema+'.'+e.table)&&
      (e.kind==='rls-mode'?['enable','disable','force','no-force'].includes(e.action):/^[a-z_][a-z0-9_]*$/.test(e.name||'')))&&
    x.opaque.every(e=>validPoint(e)&&validDigest(e)&&e.kind==='opaque-rls-mention');
  if(!valid(base)||!valid(head))return {status:'incomparable',reason:'invalid-or-incomplete-explicit-rls-inventory',contracts:[],opaqueChanges:[]};
  const diff=new Set(diffPaths),key=e=>JSON.stringify([e.origin,e.schema,e.table,e.kind==='rls-mode'?'rls-mode':e.name]);
  const group=(list,keyFn)=>{const m=new Map();for(const e of list){const k=keyFn(e);if(!m.has(k))m.set(k,[]);m.get(k).push(e);}return m;};
  const signatures=rows=>JSON.stringify([...rows].sort((a,b)=>a.path.localeCompare(b.path)||a.line-b.line).map(e=>[e.kind,e.statementDigest]));
  const compare=(x,y,keyFn)=>{
    const b=group(x,keyFn),h=group(y,keyFn),out=[];
    for(const k of new Set([...b.keys(),...h.keys()])){
      const old=b.get(k)||[],next=h.get(k)||[],changed=[...new Set([...old,...next].map(e=>e.path))].filter(p=>diff.has(p)).sort();
      if(!changed.length||signatures(old)===signatures(next))continue;
      out.push({identity:JSON.parse(k),changedEvidence:changed,baseCount:old.length,headCount:next.length,
        lostDeclarations:Math.max(0,old.length-next.length),newDeclarations:Math.max(0,next.length-old.length),
        fingerprintChanged:old.length>0&&next.length>0,baseEvidence:old,headEvidence:next});
    }
    return out.sort((a,b)=>JSON.stringify(a.identity).localeCompare(JSON.stringify(b.identity)));
  };
  const contracts=compare(base.declarations,head.declarations,key);
  const tableKey=e=>JSON.stringify([e.origin,e.schema,e.table]);
  const tableB=group(base.declarations,tableKey),tableH=group(head.declarations,tableKey);
  // A rename and a later operation under the new name can change meaning if
  // reordered, despite unchanged individual policy groups. Preserve the
  // table-level source order, without asserting runtime execution or identity.
  const sortedDigests=rows=>JSON.stringify(rows.map(e=>JSON.stringify([e.kind,e.statementDigest])).sort());
  for(const [k,old] of tableB){
    const next=tableH.get(k)||[];
    if(old.length<2||old.length!==next.length||sortedDigests(old)!==sortedDigests(next)||signatures(old)===signatures(next))continue;
    const changed=[...new Set([...old,...next].map(e=>e.path))].filter(p=>diff.has(p)).sort();
    if(!changed.length||contracts.some(c=>JSON.stringify(c.identity.slice(0,3))===k))continue;
    contracts.push({identity:[...JSON.parse(k),'source-order','table'],changeType:'table-order-only',changedEvidence:changed,
      baseCount:old.length,headCount:next.length,lostDeclarations:0,newDeclarations:0,fingerprintChanged:false,
      baseEvidence:old,headEvidence:next});
  }
  contracts.sort((a,b)=>JSON.stringify(a.identity).localeCompare(JSON.stringify(b.identity)));
  return {status:'comparable',reason:null,contracts,opaqueChanges:compare(base.opaque,head.opaque,e=>JSON.stringify([e.origin,e.path])),finite:compareFiniteRlsInventory(base.finite,head.finite,diffPaths),privileges:compareExplicitPrivilegeInventory(base.privileges,head.privileges,diffPaths)};
}


export function lineageFromTree(treeMap,readBlob) {
  const files=[],bootstrap=[];
  for(const [path,obj] of [...treeMap].sort((a,b)=>a[0].localeCompare(b[0]))) {
    const isBootstrap=/^supabase\/bootstrap\/(?:git-only-sql\/)?[^/]+\.sql$/.test(path);
    if(!isBootstrap&&!/^supabase\/migrations\/(?:rollback\/)?[^/]+\.sql$/.test(path))continue;
    let code=null;
    if(obj?.type==='blob'&&['100644','100755'].includes(obj.mode)&&Number.isSafeInteger(obj.bytes)&&obj.bytes>=0&&obj.bytes<=512*1024&&/^[a-f0-9]{40}$/.test(obj.blobSha??'')){
      try {const value=readBlob(obj.blobSha,path);if(typeof value==='string')code=value;} catch {}
    }
    (isBootstrap?bootstrap:files).push({path,blob:obj?.blobSha,code});
  }
  return buildExplicitRoutineLineage(files,bootstrap);
}

export function selfTestSqlLineage(assert) {
  selfTestReviewedCheckCandidates(assert,{scanStatements,explicitColumnsInStatement,explicitCheckInventoryInStatement,splitSqlParts,lexSqlTopLevel,checkPredicateColumnReferences});
  const f=(i,code,folder='')=>({path:'supabase/migrations/'+folder+'2026010'+i+'000000_x.sql',blob:String(i).repeat(40),code});
  const decl=(id='public.f',arg='p uuid',replace='or replace ')=>"CREATE "+replace+"FUNCTION "+id+"("+arg+") RETURNS text AS $$ SELECT 'x;'; $$ LANGUAGE sql;";
  const build=buildExplicitRoutineLineage;
  {
    const source=f(1,'ALTER TABLE public.a ENABLE ROW LEVEL SECURITY;\nDROP POLICY IF EXISTS p ON public.a;\nCREATE POLICY p ON public.a FOR SELECT USING (true);');
    const before=build([source]).rlsLineage;
    assert.equal(before.databaseState,'not-verified');assert.equal(before.declarations.length,3);assert.equal(before.declarations[2].explicitCommand,'select');
    const change=build([{...source,code:source.code.replace('USING (true)','USING (false)')}]).rlsLineage;
    const different=compareExplicitRlsInventory(before,change,[source.path]);
    assert.equal(different.status,'comparable');assert.equal(different.contracts.length,1);assert.equal(different.contracts[0].fingerprintChanged,true);
    const reordered=build([{...source,code:'ALTER TABLE public.a ENABLE ROW LEVEL SECURITY;\nCREATE POLICY p ON public.a FOR SELECT USING (true);\nDROP POLICY IF EXISTS p ON public.a;'}]).rlsLineage;
    assert.equal(compareExplicitRlsInventory(before,reordered,[source.path]).contracts.length,1);
    const renameDrop=f(1,'ALTER POLICY p ON public.a RENAME TO q;\nDROP POLICY q ON public.a;');
    const originalOrder=build([renameDrop]).rlsLineage;
    const swappedOrder=build([{...renameDrop,code:'DROP POLICY q ON public.a;\nALTER POLICY p ON public.a RENAME TO q;'}]).rlsLineage;
    const tableOrder=compareExplicitRlsInventory(originalOrder,swappedOrder,[renameDrop.path]);
    assert.equal(tableOrder.contracts.length,1);assert.equal(tableOrder.contracts[0].changeType,'table-order-only');
    assert.equal(tableOrder.contracts[0].lostDeclarations,0);assert.equal(tableOrder.contracts[0].newDeclarations,0);
    assert.equal(compareExplicitRlsInventory(originalOrder,originalOrder,[renameDrop.path]).contracts.length,0);
    assert.equal(compareExplicitRlsInventory(originalOrder,swappedOrder,['unrelated.ts']).contracts.length,0);
    const opaque=build([f(1,"DO $$ BEGIN EXECUTE 'CREATE POLICY p ON a'; END $$;")]).rlsLineage;
    assert.equal(opaque.declarations.length,0);assert.equal(opaque.opaque.length,1);
    const unsupported=build([f(1,'CREATE POLICY "bad name" ON public.a USING (true);')]).rlsLineage;
    assert.equal(compareExplicitRlsInventory(before,unsupported,[source.path]).status,'incomparable');
    assert.equal(parseExplicitRls('ALTER TABLE a ENABLE ROW LEVEL SECURITY').tableIdentity,null);
  }
  {
    const loop="do $$ declare t text; begin\nforeach t in array array['a','b'] loop\nexecute format('alter table public.%I enable row level security',t); execute format('drop policy if exists tenant_read on public.%I',t);\nexecute format('grant select on public.%I to authenticated',t);\nend loop; end; $$;";
    const file=f(1,loop),inventory=code=>build([{...file,code}]).rlsLineage;
    const initial=inventory(loop),finite=initial.finite;
    assert.equal(initial.declarations.length,0);assert.equal(initial.opaque.length,1);assert.equal(finite.unexpanded.length,0);
    assert.equal(finite.expanded.length,6);assert.equal(finite.expanded.filter(e=>e.kind==='rls').length,4);
    assert.deepEqual(finite.expanded.map(e=>[e.tableIdentity,e.tableLine,e.templateLine,e.tableOrdinal,e.templateOrdinal]),[['public.a',2,3,0,0],['public.a',2,3,0,1],['public.a',2,4,0,2],['public.b',2,3,1,0],['public.b',2,3,1,1],['public.b',2,4,1,2]]);
    const compare=(code,paths=[file.path])=>compareExplicitRlsInventory(initial,inventory(code),paths).finite;
    assert.equal(compare(loop).contracts.length,0);
    const removed=compare(loop.replace("'a','b'","'a'"));assert.equal(removed.contracts[0].lostDeclarations,3);assert.equal(removed.contracts[0].newDeclarations,0);
    const altered=compare(loop.replace('enable row','disable row'));assert.equal(altered.contracts[0].lostDeclarations,2);assert.equal(altered.contracts[0].newDeclarations,2);
    const reordered=compare(loop.replace("'a','b'","'b','a'"));assert.equal(reordered.contracts.length,1);assert.equal(reordered.contracts[0].lostDeclarations,0);assert.equal(reordered.contracts[0].newDeclarations,0);
    assert.equal(compare(loop.replace('enable row','disable row'),['unrelated.ts']).contracts.length,0);
    for(const bad of [loop.replace("'a','b'","'a','a'"),loop.replace("'a','b'","'A','b'"),loop.replace("'a','b'","current_setting('x'),'b'"),loop.replace('security\',t','security\',other'),loop.replace('public.%I','public.%s'),loop.replace('enable row','%I enable row'),loop.replace('end loop;','perform 1; end loop;'),loop.replace('grant select','grant truncate')]){
      const rejected=inventory(bad);assert.equal(rejected.finite.expanded.length,0);assert.equal(rejected.finite.unexpanded.length,1);assert.equal(compare(bad).status,'incomparable');
    }
  }
  {
    const source=f(1,'GRANT INSERT (tenant_id, title) ON public.tickets TO authenticated;\nREVOKE ALL ON FUNCTION public.work(uuid,text) FROM public, anon;\nGRANT EXECUTE ON FUNCTION public.work(uuid,text) TO service_role;\nGRANT SELECT ON ALL TABLES IN SCHEMA public TO authenticated;');
    const inv=code=>build([{...source,code}]).rlsLineage.privileges,initial=inv(source.code);
    assert.equal(initial.declarations.length,4);assert.deepEqual(initial.declarations[0].privileges,[{privilege:'insert',columns:['tenant_id','title']}]);assert.equal(initial.declarations[1].targets[0].identity,'public.work(uuid,text)');assert.equal(initial.declarations[3].targetKind,'schema-all-tables');
    const compare=(code,paths=[source.path])=>compareExplicitPrivilegeInventory(initial,inv(code),paths);
    assert.equal(compare(source.code).contracts.length,0);assert.equal(compare(source.code.replace('tenant_id, title','tenant_id')).contracts[0].fingerprintChanged,true);
    assert.equal(compare(source.code.replace('TO service_role','TO authenticated')).contracts[0].fingerprintChanged,true);
    assert.equal(compare(source.code.replace('uuid,text','uuid,jsonb')).contracts.length,2);
    const reordered=source.code.split('\n');[reordered[1],reordered[2]]=[reordered[2],reordered[1]];assert.equal(compare(reordered.join('\n')).contracts.length,1);
    assert.equal(compare(source.code.replace('tenant_id, title','tenant_id'),['other.ts']).contracts.length,0);
    for(const bad of ['GRANT INSERT (x) ON t TO authenticated','GRANT EXECUTE ON FUNCTION public.f(uuid) FROM public','GRANT SELECT ON public.t TO unknown_role','GRANT SELECT ON public.t TO authenticated WITH GRANT OPTION','GRANT INSERT ON FUNCTION public.f(uuid) TO authenticated','GRANT EXECUTE ON FUNCTION public.f(uuid, custom_type) TO authenticated','REVOKE SELECT ON public.t TO public']){assert.equal(parseExplicitPrivilege(bad).kind,'unsupported-explicit-privilege');assert.equal(compare(bad).status,'incomparable');}
    const opaque=inv("DO $$ BEGIN EXECUTE 'GRANT SELECT ON public.a TO authenticated'; END $$;");assert.equal(opaque.declarations.length,0);assert.equal(opaque.opaque.length,1);
    assert.equal(compareExplicitPrivilegeInventory(initial,opaque,[source.path]).opaqueChanges.length,1);
  }
  {
    const code="do $$ begin\nif exists (select 1 from pg_roles where rolname = 'service_role') then\n grant usage on schema private to service_role;\n execute 'revoke all on function private.f(uuid) from service_role';\nend if; end $$;";
    const file=f(1,code),inv=sql=>build([{...file,code:sql}]).rlsLineage.privileges,base=inv(code);
    assert.equal(base.declarations.length,0);assert.equal(base.opaque.length,1);assert.equal(base.conditional.length,2);assert.equal(base.classifications[0].classification,'conditional-source');assert.deepEqual(base.conditional.map(e=>[e.operationLine,e.operationOrdinal,e.executionForm]),[[3,0,'direct'],[4,1,'literal-execute']]);
    const compare=(sql,paths=[file.path])=>compareExplicitPrivilegeInventory(base,inv(sql),paths).conditional;
    assert.equal(compare(code).contracts.length,0);assert.equal(compare(code.replace('usage','create')).contracts[0].fingerprintChanged,true);assert.equal(compare(code.replace(" execute 'revoke all on function private.f(uuid) from service_role';",'')).contracts[0].lostDeclarations,1);
    for(const bad of [code.replace("rolname = 'service_role'","rolname = 'anon'"),code.replace('if exists','if not exists'),code.replace('from pg_roles','from another_table'),code.replace('to service_role','to authenticated'),code.replace("execute 'revoke","execute format('revoke"),code.replace('end if;','perform 1; end if;'),code.replace('end if;','else NULL; end if;')]){
      const x=inv(bad);assert.equal(x.conditional.length,0);assert.equal(x.classifications[0].classification,'unresolved');assert.equal(compare(bad).status,'incomparable');
    }
    assert.equal(compare(code.replace('usage','create'),['unrelated.ts']).contracts.length,0);
  }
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
  {
    const table='CREATE TABLE public.a (id uuid, tenant_id uuid, UNIQUE(id), FOREIGN KEY (tenant_id) REFERENCES public.b(id));';
    const extra='ALTER TABLE public.a ADD COLUMN IF NOT EXISTS status text; ALTER TABLE public.a RENAME COLUMN id TO old_id;';
    const bootstrap={path:'supabase/bootstrap/git-only-sql/fixture.sql',blob:'9'.repeat(40),code:'CREATE TABLE public.legacy (id uuid, status text);'};
    const l=build([f(1,table),f(2,extra)], [bootstrap]).columnLineage;
    assert.equal(l.databaseState,'not-verified');assert.equal(l.declarationCount,4);
    assert.equal(l.columns.length,4);assert.equal(l.columns.find(x=>x.column==='id').latestExplicitDeclaration,null);
    assert.equal(l.columns.find(x=>x.column==='old_id').latestExplicitDeclaration.renamedFrom,'id');
    assert.equal(l.bootstrap.length,2);assert.equal(l.bootstrap[0].origin,'git-only-bootstrap');
    assert.equal(l.bootstrapTables[0].tableIdentity,'public.legacy');assert.equal(l.issues.length,0);
    const repeated=build([f(1,table),f(2,'ALTER TABLE public.a ADD COLUMN IF NOT EXISTS id uuid;')]).columnLineage;
    assert.equal(repeated.columns.find(x=>x.column==='id').reason,'multiple-explicit-declarations');
    assert.equal(repeated.columns.find(x=>x.column==='id').latestExplicitDeclaration,null);
    const shape=build([f(1,table),f(2,'ALTER TABLE public.a ALTER COLUMN id SET DEFAULT gen_random_uuid(), ALTER COLUMN tenant_id DROP NOT NULL;')]).columnLineage;
    assert.equal(shape.declarationCount,2);assert.equal(shape.shapeMutationCount,2);assert.equal(shape.shapeOrderComparable,true);
    const id=shape.columns.find(x=>x.column==='id');assert.equal(id.latestExplicitDeclaration.path,f(1,table).path);
    assert.deepEqual(id.shapeEvidence.witnesses.map(e=>e.action??e.kind),['declare','set-default']);
    assert.equal(id.shapeEvidence.databaseState,'not-verified');
    const changedShape=build([f(1,table),f(2,'ALTER TABLE public.a ALTER COLUMN id SET DEFAULT NULL;')]).columnLineage;
    assert.notEqual(changedShape.columns.find(x=>x.column==='id').shapeEvidence.signature,id.shapeEvidence.signature);
    const unsupported=build([f(1,table),f(2,'ALTER TABLE public.a ALTER COLUMN id SET STATISTICS 100;')]).columnLineage;
    assert.equal(unsupported.shapeOrderComparable,false);assert.equal(unsupported.explicitOrderComparable,true);
    assert.equal(unsupported.columns.find(x=>x.column==='id').shapeEvidence,undefined);
    assert.equal(shape.shapeIssues.length,0);
    assert.equal(explicitColumnsInStatement('ALTER TABLE public.a ALTER COLUMN id TYPE text USING id::text',1).rows[0].action,'change-type');
    assert.equal(build([f(1,table),f(2,'ALTER TABLE public.a DROP COLUMN id;','rollback/')]).columnLineage.rollback.length,1);
    assert.equal(explicitColumnsInStatement("CREATE TABLE a (id uuid)",1).rows.length,0);
    const mixed=build([f(1,table),f(2,'CREATE TABLE a (id uuid); ALTER TABLE a ADD COLUMN name text;'),f(3,'ALTER TABLE public.a ADD COLUMN IF NOT EXISTS id uuid;')],
      [{...bootstrap,code:'CREATE TABLE public.a (id uuid);'}]).columnLineage;
    assert.equal(mixed.unqualified.length,2);
    assert.ok(mixed.unqualified.every(e=>e.qualification==='unqualified'&&e.schema===null&&e.tableIdentity==='a'));
    assert.equal(mixed.declarationCount,3);
    const hist=columnDeclarationCandidates(mixed,'a','id');
    assert.equal(hist.length,4);assert.equal(hist.filter(x=>x.qualification==='unqualified').length,1);
    assert.equal(hist.filter(x=>x.origin==='git-only-bootstrap').length,1);
    assert.equal(columnDeclarationCandidates(mixed,'a','name').length,1);
    assert.equal(columnDeclarationCandidates({...mixed,explicitOrderComparable:false},'a','id').length,0);
    assert.equal(explicitColumnsInStatement("CREATE TABLE public.a (id uuid)",1,{unqualified:true}).rows.length,0);
    assert.equal(explicitColumnsInStatement("CREATE TABLE public.a (id uuid, CHECK (id IS NOT NULL), unique(id))",1).rows.length,1);
    assert.equal(explicitColumnsInStatement('CREATE TABLE public.a ("id" uuid)',1).issues.length,1);
    assert.equal(build([f(1,table),f(2,'ALTER TABLE public.a ADD COLUMN "x" text;')]).columnLineage.explicitOrderComparable,false);
  }
  {
    const base="CREATE TABLE public.a (id uuid, tenant_id uuid, constraint fk FOREIGN KEY (tenant_id, id) REFERENCES public.b(tenant_id,id) ON DELETE SET NULL (id));";
    const fk=build([f(1,base)]).foreignKeyLineage,r=fk.declarations[0];
    assert.equal(fk.databaseState,'not-verified');assert.equal(fk.declarations.length,1);assert.equal(r.constraintName,'fk');
    assert.deepEqual(r.sourceColumns,['tenant_id','id']);assert.deepEqual(r.targetColumns,['tenant_id','id']);assert.deepEqual(r.actions.deleteColumns,['id']);
    assert.equal(fk.named[0].latestExplicitDeclaration.targetIdentity,'public.b');
    const drop='ALTER TABLE public.a DROP CONSTRAINT IF EXISTS fk;';
    assert.equal(build([f(1,base),f(2,drop)]).foreignKeyLineage.named[0].latestExplicitDeclaration,null);
    assert.equal(build([f(1,base),f(2,drop,'rollback/')]).foreignKeyLineage.rollback.length,1);
    assert.equal(build([f(1,base),f(2,base)]).foreignKeyLineage.explicitOrderComparable,false);
    assert.equal(build([f(1,"CREATE TABLE public.a (id uuid references auth.users(id));")]).foreignKeyLineage.unnamedDeclarationCount,1);
    const managed=build([f(1,'CREATE TABLE public.a (id uuid REFERENCES auth.users(id));')]).foreignKeyLineage;
    const valid=e=>/^[a-f0-9]{40}$/.test(e.blob)&&e.line>0;
    const endpoint=(id,defs=managed.tableDeclarations)=>describeForeignKeyEndpoint(id,defs,valid);
    assert.equal(endpoint('public.a').status,'unique-qualified-declaration');
    assert.equal(endpoint('auth.users').status,'qualified-auth-reference-no-local-definition');
    assert.equal(endpoint('public.users').status,'no-standard-declaration');
    assert.equal(endpoint('auth.users',build([f(1,'CREATE TABLE public.users (id uuid);')]).foreignKeyLineage.tableDeclarations).status,'qualification-not-proven');
    const custom=build([f(1,'CREATE TABLE a (id uuid);'),f(2,'CREATE TABLE public.a (id uuid);')]).foreignKeyLineage;
    assert.equal(endpoint('public.a',custom.tableDeclarations).status,'multiple-standard-declarations');
    assert.equal(endpoint('public.a',custom.tableDeclarations).candidates.length,2);
    assert.equal(endpoint('public.a',[{...managed.tableDeclarations[0],blob:'bad'}]).status,'invalid-definition-evidence');
    assert.equal(endpoint('public.a',[{...managed.tableDeclarations[0],schema:null}]).status,'qualification-not-proven');
    assert.equal(endpoint('bad').status,'invalid-identity-or-inventory');
    assert.equal(endpoint('auth.users',build([f(1,'CREATE TABLE auth.users (id uuid);')]).foreignKeyLineage.tableDeclarations).status,'unique-qualified-declaration');

    assert.equal(explicitForeignKeysInStatement("CREATE TABLE public.a (id uuid REFERENCES b(id))",1).issues.length,1);
    assert.equal(explicitForeignKeysInStatement("CREATE TABLE public.a (id uuid REFERENCES public.b(id) ON DELETE SET NULL (bad))",1).issues.length,1);
    assert.equal(explicitForeignKeysInStatement("CREATE TABLE public.a (id uuid REFERENCES public.b(id) ON UPDATE SET NULL (id))",1).issues.length,1);
    assert.equal(explicitForeignKeysInStatement("CREATE TABLE public.a (x text default 'REFERENCES public.fake(id)')",1).declarations.length,0);
    assert.equal(explicitForeignKeysInStatement("DO $$ BEGIN EXECUTE 'CREATE TABLE public.a (f uuid REFERENCES public.b(id))'; END $$",1).declarations.length,0);
    const alt=explicitForeignKeysInStatement("ALTER TABLE public.a\n ADD CONSTRAINT x FOREIGN KEY (a,b) REFERENCES public.b(a,b),\n DROP CONSTRAINT IF EXISTS y,\n ADD COLUMN z uuid REFERENCES public.c(id)",100);
    assert.equal(alt.declarations.length,2);assert.equal(alt.declarations[0].line,101);assert.equal(alt.declarations[1].line,103);assert.equal(alt.drops[0].constraintName,'y');
  }
  {
    const d='ALTER TABLE public.a DROP CONSTRAINT IF EXISTS c';
    const a="ALTER TABLE public.a ADD CONSTRAINT c CHECK (x IN ('a,b','c'))";
    const e=code=>build([f(1,code)]).foreignKeyLineage.checkDropEvidence;
    const first=e(d+'; '+a+';').rows[0]; // two statements on same line
    assert.equal(first.priorCheckDeclarations.length,0);
    assert.equal(first.subsequentCheckDeclarations.length,1);
    assert.equal(first.droppedConstraintType,'not-verified');
    assert.equal(first.subsequentCheckDeclarations[0].definitionDigest.length,64);
    assert.equal(e(a+'; '+d+';').rows[0].priorCheckDeclarations.length,1);
    const compound=e('ALTER TABLE public.a DROP CONSTRAINT c,\n ADD CONSTRAINT c CHECK (x > 0);').rows[0];
    assert.equal(compound.subsequentCheckDeclarations[0].line,2);
    assert.equal(compound.subsequentCheckDeclarations[0].clauseIndex,1);
    assert.equal(e('CREATE TABLE public.a(x int CONSTRAINT c CHECK(x > 0)); '+d+';').rows[0].priorCheckDeclarations.length,1);
    assert.equal(e(d+'; '+a.replace('public.a','private.a')+';').rows[0].subsequentCheckDeclarations.length,0);
    assert.equal(e(d+'; '+a.replace('CONSTRAINT c','CONSTRAINT other')+';').rows[0].subsequentCheckDeclarations.length,0);
    assert.equal(e(d+"; DO $$ BEGIN EXECUTE 'ALTER TABLE public.a ADD CONSTRAINT c CHECK (x > 0)'; END $$;").rows[0].subsequentCheckDeclarations.length,0);
    assert.equal(e(d+"; CREATE TABLE public.a (x text DEFAULT 'CONSTRAINT c CHECK(x)');").rows[0].subsequentCheckDeclarations.length,0);
    assert.equal(e(d+'; ALTER TABLE public.a ADD CONSTRAINT c UNIQUE (x);').rows[0].subsequentCheckDeclarations.length,0);
    assert.equal(e(d+'; ALTER TABLE a ADD CONSTRAINT c CHECK(x > 0);').rows[0].subsequentCheckDeclarations.length,0);
    assert.equal(build([f(1,d+';'),f(2,a+';','rollback/')]).foreignKeyLineage.checkDropEvidence.rows[0].subsequentCheckDeclarations.length,0);
    assert.equal(build([f(1,d+';'),f(1,a+';')]).foreignKeyLineage.checkDropEvidence.status,'unavailable');
    const exact=build([f(1,d+'; '+a+';')]).foreignKeyLineage;
    assert.equal(exact.unmatchedConstraintDrops.length,1);
    assert.equal(exact.checkDropEvidence.rows.length,1);
  }
  {
    const inv=sql=>build([f(1,sql)]).checkInventory;
    const predicate=sql=>inv(sql).predicateColumnEvidence;
    const witness=sql=>predicate(sql).rows[0];
    const refs=sql=>witness(sql).references.map(r=>r.column);
    const example='CREATE TABLE public.a (x int, y int, z text, CHECK (x >= 0 AND y > x AND length(z)>0));';
    assert.deepEqual(refs(example),['x','y','z']);
    assert.equal(witness(example).status,'same-create-source-witnesses');
    assert.equal(predicate(example).coverageComplete,false);
    assert.equal(predicate(example).databaseState,'not-verified');
    const multi=witness('CREATE TABLE public.a (\n x int,\n y int,\n CHECK (x <\n y));');
    assert.deepEqual(multi.references.map(r=>[r.column,r.declarationLine,r.referenceLines]),[['x',2,[4]],['y',3,[5]]]);
    assert.deepEqual(refs("CREATE TABLE public.a (x int, y text, CHECK (y IN ('x','it''s x')));"),['y']);
    assert.deepEqual(refs("CREATE TABLE public.a (length int, x text, CHECK (length(x)>length));"),['length','x']);
    assert.deepEqual(refs("CREATE TABLE public.a (x timestamptz, y timestamptz, CHECK (isfinite(x) AND y <= x + interval '24 hours'));"),['x','y']);
    assert.deepEqual(refs('CREATE TABLE public.a (x int, y int, CHECK (x NOT BETWEEN 1 AND 10 OR y IS NOT NULL));'),['x','y']);
    assert.deepEqual(refs('CREATE TABLE public.a (x int, CHECK ((x + 1e3) > 0));'),['x']);
    assert.deepEqual(refs('CREATE TABLE public.a (x int, CHECK (true));'),[]);
    // The simple PostgreSQL regex operator is a lexical witness only; no regex evaluation.
    const regexCheck=expr=>'CREATE TABLE public.a (x text, y text, CHECK ('+expr+'));';
    assert.deepEqual(refs(regexCheck("x ~ '^[y]$'")),['x']);
    assert.deepEqual(refs(regexCheck('x ~ y')),['x','y']);
    assert.deepEqual(refs(regexCheck("x = '~y'")),['x']);
    for(const expr of ['x ~ missing',"x ~* 'a'","x !~ 'a'","x !~* 'a'","x ~ 'a' AND y::text = 'b'"]){
      assert.equal(witness(regexCheck(expr)).status,'unresolved');
      assert.deepEqual(refs(regexCheck(expr)),[]);
    }
    assert.equal(witness('CREATE TABLE public.a (x int, CHECK (x::int > 0));').status,'unresolved');
    assert.equal(witness('CREATE TABLE public.a (x int, CHECK (private.fn(x)));').status,'unresolved');
    assert.equal(witness('CREATE TABLE public.a (x int, CHECK (fn(x)));').reason,'unsupported-predicate-function');
    assert.equal(witness('CREATE TABLE public.a (x int, CHECK (x>missing));').reason,'unknown-same-statement-column');
    assert.deepEqual(refs('CREATE TABLE public.a (x int, CHECK (x>missing));'),[]);
    assert.equal(witness('CREATE TABLE public.a (x int, x int, CHECK (x>0));').reason,'ambiguous-same-statement-column');
    assert.equal(witness('CREATE TABLE a (x int, CHECK (x>0));').reason,'unqualified-table');
    assert.equal(witness('CREATE TABLE public.a (x int); ALTER TABLE public.a ADD CHECK (x>0);').reason,'alter-history-not-proven');
    const sameAdd='ALTER TABLE public.a ADD COLUMN IF NOT EXISTS x int CHECK (x>0);';
    assert.equal(witness(sameAdd).status,'same-conditional-add-column-source-witness');
    assert.equal(predicate(sameAdd).scope,REVIEWED_CHECK_SCOPE);
    assert.deepEqual(refs(sameAdd),['x']);
    assert.equal(witness(sameAdd).references[0].conditional,true);
    const multilineAdd=witness('ALTER TABLE public.a ADD COLUMN IF NOT EXISTS x int\n CHECK (x>0);');
    assert.equal(multilineAdd.references[0].declarationLine,1);
    assert.deepEqual(multilineAdd.references[0].referenceLines,[2]);
    for(const sql of [sameAdd.replace('public.a','a'),sameAdd.replace(' IF NOT EXISTS',''),
      sameAdd.replace('x>0','true'),sameAdd.replace('x>0','x>y'),sameAdd.replace('x>0','x::int>0'),
      'ALTER TABLE public.a ADD COLUMN IF NOT EXISTS x int, ADD CHECK(x>0);',
      'ALTER TABLE public.a ADD COLUMN IF NOT EXISTS y int, ADD COLUMN IF NOT EXISTS x int CHECK (x>y);']){
      assert.equal(witness(sql).reason,'alter-history-not-proven');
      assert.deepEqual(refs(sql),[]);
    }
    const nearAdd='ALTER TABLE public.a ADD COLUMN IF NOT EXISTS x int;';
    const nearDrop='ALTER TABLE public.a DROP CONSTRAINT IF EXISTS c;';
    const nearCheck='ALTER TABLE public.a ADD CONSTRAINT c CHECK(x>0);';
    for(const sql of [nearAdd+nearCheck,nearAdd+nearDrop+nearCheck]){
      const row=witness(sql);assert.equal(row.status,'nearby-conditional-add-source-witnesses');
      assert.equal(row.nearbyDeclaration.historicalBinding,'not-verified');
      assert.equal(row.nearbyDeclaration.statementOrdinal,1);assert.deepEqual(row.references.map(r=>r.column),['x']);
    }
    for(const sql of [nearAdd+'DO $$ BEGIN NULL; END $$;'+nearCheck,nearAdd+'SELECT 1;'+nearCheck,
      nearAdd+'ALTER TABLE public.a DROP COLUMN x;'+nearCheck,nearAdd+nearDrop.replace(' c;',' other;')+nearCheck,
      nearAdd.replace(' IF NOT EXISTS','')+nearCheck,nearAdd.replace('public.a','private.a')+nearCheck,
      nearAdd+nearCheck.replace('x>0','x>y'),nearAdd+nearCheck.replace('x>0','true'),nearAdd+nearCheck.replace('x>0','x::int>0'),
      nearAdd.replace('x int','x int, ADD COLUMN IF NOT EXISTS x int')+nearCheck,
      nearAdd+nearCheck.replace('CHECK(x>0);','CHECK(x>0), DROP COLUMN x;'),nearCheck,nearAdd+nearDrop+nearDrop+nearCheck]){
      assert.equal(witness(sql).reason,'alter-history-not-proven');assert.deepEqual(refs(sql),[]);
    }
    assert.equal(build([f(1,nearAdd),f(2,nearCheck)]).checkInventory.predicateColumnEvidence.rows[0].reason,'alter-history-not-proven');
    const localCreate='CREATE TABLE IF NOT EXISTS a (x int CHECK (x>0));';
    assert.equal(witness(localCreate).status,'unqualified-same-create-local-source-witness');
    assert.equal(witness(localCreate).schema,null);assert.equal(witness(localCreate).sourceIdentity,null);
    assert.deepEqual(refs(localCreate),['x']);
    for(const sql of [localCreate.replace(' IF NOT EXISTS',''),localCreate.replace('x>0','x>y'),
      localCreate.replace('x>0','true'),localCreate.replace('x int','x int, x int'),
      'CREATE TABLE IF NOT EXISTS a (x int, CHECK (x>0));',
      'CREATE TABLE IF NOT EXISTS a (x int CHECK(x>0), "y" int);']){
      assert.equal(witness(sql).reason,'unqualified-table');assert.deepEqual(refs(sql),[]);
    }
    const hist=predicate('CREATE TABLE public.a (x int, CHECK (x>0)); ALTER TABLE public.a DROP COLUMN x; ALTER TABLE public.a ADD COLUMN x text;');
    assert.equal(hist.rows[0].references[0].declarationClauseIndex,0);
    const repeatedCreate=predicate('CREATE TABLE public.a (x int, CHECK(x>0)); CREATE TABLE public.a (y int, CHECK(x>0));');
    assert.equal(repeatedCreate.rows[0].status,'same-create-source-witnesses');
    assert.equal(repeatedCreate.rows[1].reason,'unknown-same-statement-column');
    assert.notEqual(repeatedCreate.rows[0].statementOrdinal,repeatedCreate.rows[1].statementOrdinal);
    assert.equal(witness('CREATE TABLE public.a (x int, "y" int, CHECK(x>0));').reason,'partial-same-statement-columns');
    assert.equal(witness('CREATE TABLE public.a (x int, CHECK (x > '+('('.repeat(70))+'1'+(')'.repeat(70))+'));').reason,'predicate-budget');
    assert.equal(predicate('CREATE TABLE public.a (x int CHECK(x>0)); ALTER TABLE public.a VALIDATE CONSTRAINT c;').rows.length,1);
    assert.equal(build([f(1,'CREATE TABLE public.a (x int CHECK(x>0));','rollback/')]).checkInventory.predicateColumnEvidence.rows.length,0);
    assert.equal(build([f(1,example),f(1,example)]).checkInventory.predicateColumnEvidence.status,'partial-source-witnesses');
    const c=inv("CREATE TABLE public.a (x int CHECK (x>0), y text DEFAULT 'check (false)', CONSTRAINT c CHECK ((x+1)>0));");
    assert.equal(c.rows.length,2);
    assert.equal(c.rows[0].column,'x');
    assert.equal(c.rows[0].constraintName,null);
    assert.equal(c.rows[1].constraintName,'c');
    assert.equal(c.rows[1].column,null);
    assert.equal(c.rows[0].sourceIdentity,'public.a');
    assert.equal(c.coverageComplete,false);
    assert.equal(c.databaseState,'not-verified');
    const u=inv('CREATE TABLE a (x int CONSTRAINT c CHECK(x>0) CHECK(x<10));');
    assert.equal(u.rows.length,2);
    assert.equal(u.rows[0].sourceIdentity,null);
    assert.equal(u.rows[0].schema,null);
    assert.equal(u.rows[1].checkIndex,1);
    assert.equal(u.rows[1].column,'x');
    const m=inv('ALTER TABLE public.a ADD CONSTRAINT c CHECK (x>0) NOT VALID,\n VALIDATE CONSTRAINT c, ADD COLUMN z int CHECK(z>0);');
    assert.equal(m.rows.length,3);
    assert.equal(m.rows[0].notValid,true);
    assert.equal(m.rows[1].kind,'validate-constraint');
    assert.equal(m.rows[1].constraintType,'not-verified');
    assert.equal(m.rows[1].line,2);
    assert.equal(m.rows[2].column,'z');
    const normal=inv('ALTER TABLE public.a ADD CONSTRAINT c CHECK (x>0);');
    assert.equal(normal.rows[0].notValid,false);
    assert.equal(normal.rows[0].predicateDigest,m.rows[0].predicateDigest);
    assert.equal(inv('ALTER TABLE public.a ADD CHECK (x>0) NO INHERIT;').rows[0].noInherit,true);
    assert.equal(inv("DO $$ BEGIN EXECUTE 'ALTER TABLE public.a ADD CHECK(x>0)'; END $$;").rows.length,0);
    assert.equal(inv("CREATE POLICY c ON public.a WITH CHECK (x>0);").rows.length,0);
    assert.equal(inv("CREATE TABLE public.a (x text DEFAULT 'CHECK(x>0)');").rows.length,0);
    assert.equal(inv('CREATE TABLE "a" (x int CHECK(x>0));').issues[0].reason,'unsupported-check-table-header');
    assert.equal(inv('CREATE TABLE public.a (x int CONSTRAINT "c" CHECK(x>0));').issues[0].reason,'unsupported-check-name');
    assert.equal(inv('ALTER TABLE public.a ADD CHECK (x>0) unexpected;').status,'partial-source-witnesses');
    assert.equal(inv('ALTER TABLE public.a VALIDATE CONSTRAINT "c";').issues[0].reason,'unsupported-validate-constraint');
    assert.equal(build([f(1,'CREATE TABLE public.a (x int CHECK(x>0));','rollback/')]).checkInventory.rows.length,0);
    assert.equal(build([f(1,'CREATE TABLE public.a (x int CHECK(x>0));'),f(1,'CREATE TABLE public.b (x int CHECK(x>0));')]).checkInventory.status,'partial-source-witnesses');
  }
  const trigger="CREATE TRIGGER trg BEFORE INSERT OR UPDATE OF state, status ON public.jobs FOR EACH ROW EXECUTE FUNCTION private.guard()";
  const guard="CREATE FUNCTION private.guard() RETURNS trigger AS $$ BEGIN RETURN NEW; END $$ LANGUAGE plpgsql;";
  const trg=build([f(1,guard),f(2,trigger+';')]).triggerLineage;
  assert.equal(trg.declarationCount,1);assert.equal(trg.databaseState,'not-verified');
  assert.equal(trg.triggers[0].identity,'public.jobs#trg');assert.equal(trg.triggers[0].latestExplicitDeclaration.routineIdentity,'private.guard()');
  assert.deepEqual(trg.triggers[0].latestExplicitDeclaration.events,[{event:'insert',columns:[]},{event:'update',columns:['state','status']}]);
  const dropTrigger='DROP TRIGGER IF EXISTS trg ON public.jobs;';
  assert.equal(build([f(1,trigger+';'),f(2,dropTrigger)]).triggerLineage.triggers[0].latestExplicitDeclaration,null);
  assert.equal(build([f(1,trigger+';'),f(2,dropTrigger+trigger+';')]).triggerLineage.triggers[0].history.length,3);
  assert.equal(build([f(1,trigger+';'),f(2,dropTrigger,'rollback/')]).triggerLineage.rollback.length,1);
  assert.equal(build([f(1,trigger+';'),f(2,trigger+';')]).triggerLineage.explicitOrderComparable,false);
  assert.equal(build([f(1,trigger+';'),f(2,trigger.replace('CREATE TRIGGER','CREATE OR REPLACE TRIGGER')+';')]).triggerLineage.explicitOrderComparable,true);
  assert.equal(build([f(1,"DO $$ BEGIN EXECUTE 'CREATE TRIGGER fake'; END $$;")]).triggerLineage.declarationCount,0);
  assert.equal(parseTriggerDeclaration(trigger.replace('public.jobs','jobs')),null);
  assert.equal(parseTriggerDeclaration(trigger.replace('private.guard()','private.guard(\'x\')')),null);
  assert.equal(parseTriggerDeclaration(trigger.replace('BEFORE INSERT OR UPDATE OF state, status','BEFORE TRUNCATE')),null);
  assert.equal(parseTriggerDeclaration(trigger.replace('BEFORE INSERT OR UPDATE OF state, status','BEFORE INSERT OR INSERT')),null);
  assert.equal(parseTriggerDeclaration(trigger.replace('FOR EACH ROW','FOR EACH ROW WHEN (new.kind = \'comment\')')).conditionPresent,true);
  assert.equal(build([f(1,trigger+';'),f(2,'ALTER TRIGGER trg ON public.jobs RENAME TO new_trg;')]).triggerLineage.explicitOrderComparable,false);
  assert.equal(build([f(1,trigger+';'),f(2,'ALTER TRIGGER trg ON public.jobs RENAME TO new_trg;')]).triggerLineage.triggers[0].latestExplicitDeclaration,null);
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
