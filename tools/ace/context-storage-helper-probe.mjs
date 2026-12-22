import ts from 'typescript';

const route = 'app/regulatory/d/[token]/route.ts';
const helper = 'lib/regulatory-documents.ts';
const factoryPath = 'lib/supabase-admin.ts';
const source = 'api:GET /regulatory/d/[token]';
const shaRe = /^[a-f0-9]{40}$/;
const one = xs => xs.length === 1 ? xs[0] : null;
const has = (n,k) => n.modifiers?.some(x=>x.kind===k);
const member = (n,k) => n && ts.isPropertyAccessExpression(n) && !n.questionDotToken && n.name.text===k;
function walk(n,accept,out=[],stop=()=>false) {
  if (accept(n)) out.push(n);
  if (!stop(n)) ts.forEachChild(n,x=>{walk(x,accept,out,stop);});
  return out;
}
function imported(sf,pkg,name) {
  return one(sf.statements.filter(n=>ts.isImportDeclaration(n)&&ts.isStringLiteral(n.moduleSpecifier)
    && n.moduleSpecifier.text===pkg&&!n.importClause?.isTypeOnly)
    .flatMap(n=>[...(n.importClause?.namedBindings?.elements??[])])
    .filter(x=>!x.isTypeOnly&&(x.propertyName??x.name).text===name).map(x=>x.name));
}
const decls = statements => statements.flatMap(n=>ts.isVariableStatement(n)&&(n.declarationList.flags&ts.NodeFlags.Const)
  ? [...n.declarationList.declarations] : []);
const exportedAsync = (sf,name) => one(sf.statements.filter(n=>ts.isFunctionDeclaration(n)&&n.name?.text===name
  && has(n,ts.SyntaxKind.ExportKeyword)&&has(n,ts.SyntaxKind.AsyncKeyword)&&n.body));

// Targeted static proof of the public regulatory download, not proof of an HTTP caller
// or a generic proof of arbitrary inter-module object propagation.
export function identifyRegulatoryDownload(blobs) {
  const opts={noLib:true,noResolve:true}, host=ts.createCompilerHost(opts);
  host.getSourceFile=(n,l)=>blobs[n]?ts.createSourceFile(n,blobs[n].code,l,true):undefined;
  const program=ts.createProgram([route,helper],opts,host), c=program.getTypeChecker();
  const r=program.getSourceFile(route), l=program.getSourceFile(helper);
  if (!r||!l||program.getSyntacticDiagnostics().length) return null;
  const symbol = n => !n||!ts.isIdentifier(n) ? null : ts.isShorthandPropertyAssignment(n.parent)
    ? c.getShorthandAssignmentValueSymbol(n.parent) : c.getSymbolAtLocation(n);
  const same = (a,b) => {const x=symbol(a);return Boolean(x&&x===symbol(b));};
  const refs = (scope,name) => walk(scope,n=>same(n,name));
  const read = (n,name) => n&&ts.isCallExpression(n)&&!n.questionDotToken&&same(n.expression,name);
  const h=exportedAsync(r,'GET'), f=exportedAsync(l,'resolveRegulatoryPublicArtifact');
  const load=imported(r,'@/lib/regulatory-documents','resolveRegulatoryPublicArtifact');
  const bucket=imported(r,'@/lib/regulatory-documents','REGULATORY_DOCUMENT_BUCKET');
  const factory=imported(l,'@/lib/supabase-admin','createSupabaseAdmin');
  if (!h||!f||!load||!bucket||!factory) return null;
  const literal=one(decls(l.statements.filter(n=>has(n,ts.SyntaxKind.ExportKeyword))).filter(n=>ts.isIdentifier(n.name)
    && n.name.text==='REGULATORY_DOCUMENT_BUCKET'&&n.initializer&&ts.isStringLiteral(n.initializer)));
  if (!literal||literal.initializer.text!=='regulatory-documents'||refs(l,literal.name).length!==1
      ||refs(l,f.name).length!==1||refs(r,h.name).length!==1) return null;

  const created=one(decls(f.body.statements).filter(n=>ts.isIdentifier(n.name)&&read(n.initializer,factory)));
  if (!created||refs(l,factory).length!==2) return null;
  const returns=walk(f.body,ts.isReturnStatement,[],n=>ts.isFunctionLike(n));
  const returned=one(returns.filter(x=>x.expression?.kind!==ts.SyntaxKind.NullKeyword));
  const obj=returned?.expression;
  if (!obj||returned.parent!==f.body||!ts.isObjectLiteralExpression(obj)
      ||obj.properties.some(x=>!ts.isShorthandPropertyAssignment(x)||x.objectAssignmentInitializer)) return null;
  const returnedAdmin=one(obj.properties.filter(x=>x.name.text==='admin'));
  if (!returnedAdmin||!same(returnedAdmin.name,created.name)
      ||f.body.statements.indexOf(created.parent.parent)>=f.body.statements.indexOf(returned)) return null;
  // No aliases, property mutations, assignments, escapes, or other consumers of the
  // returned factory client. The only other references may be direct table reads.
  if (refs(f.body,created.name).some(n=>n!==created.name&&n!==returnedAdmin.name
      && !(member(n.parent,'from')&&n.parent.expression===n&&ts.isCallExpression(n.parent.parent)
        && n.parent.parent.expression===n.parent))) return null;

  const result=one(decls(h.body.statements).filter(x=>ts.isIdentifier(x.name)&&x.initializer
    &&ts.isAwaitExpression(x.initializer)&&read(x.initializer.expression,load)));
  if (!result||refs(r,load).length!==2) return null;
  const guard=one(h.body.statements.filter(n=>ts.isIfStatement(n)&&!n.elseStatement
    &&ts.isPrefixUnaryExpression(n.expression)&&n.expression.operator===ts.SyntaxKind.ExclamationToken
    &&same(n.expression.operand,result.name)&&ts.isReturnStatement(n.thenStatement)));
  const pick=one(decls(h.body.statements).filter(x=>ts.isObjectBindingPattern(x.name)&&same(x.initializer,result.name)));
  const admin=pick&&one([...pick.name.elements].filter(x=>!x.dotDotDotToken&&!x.initializer
    &&ts.isIdentifier(x.name)&&(x.propertyName??x.name).getText(r)==='admin'));
  if (!guard||!admin||refs(h.body,result.name).length!==3) return null;
  const use=one(walk(h.body,n=>ts.isCallExpression(n)&&!n.questionDotToken&&member(n.expression,'download')
    &&ts.isCallExpression(n.expression.expression)&&!n.expression.expression.questionDotToken
    &&member(n.expression.expression.expression,'from')
    &&member(n.expression.expression.expression.expression,'storage')
    &&same(n.expression.expression.expression.expression.expression,admin.name)
    &&same(n.expression.expression.arguments[0],bucket),[],ts.isFunctionLike));
  if (!use||refs(h.body,admin.name).length!==2||refs(r,bucket).length!==2
      ||!ts.isAwaitExpression(use.parent)||!ts.isVariableDeclaration(use.parent.parent)) return null;
  const top=use.parent.parent.parent.parent;
  const i=n=>h.body.statements.indexOf(n);
  if (i(top)<0||i(result.parent.parent)>=i(guard)||i(guard)>=i(pick.parent.parent)||i(pick.parent.parent)>=i(top)) return null;
  const e=(sf,n,role)=>({path:sf.fileName,blob:blobs[sf.fileName].blob,line:sf.getLineAndCharacterOfPosition(n.getStart(sf)).line+1,role});
  return {bucket:literal.initializer.text,from:source,httpCallerEvidence:false,evidence:[
    e(l,literal,'bucket-constant'),e(l,created,'factory'),e(l,returned,'helper-return'),
    e(r,result,'awaited-helper'),e(r,guard,'null-guard'),e(r,pick,'destructured-client'),
    e(r,use.expression.expression.arguments[0],'bucket-argument'),
  ]};
}

// Link fresh proof after per-blob cache. Strict exact files and unique module paths;
// no result when a blob is unanalysed, the SQL declaration is absent, or provenance changes.
export function addRegulatoryDownload(analyses, tree, readBlob, identify=identifyRegulatoryDownload, maxBytes=512*1024) {
  const extensions=['.ts','.tsx','.js','.jsx','.mjs','.mts','.cts','.cjs','.d.ts'];
  for (const [stem,expected] of [['lib/regulatory-documents',helper],['lib/supabase-admin',factoryPath]]) {
    const matches=[stem,...extensions.map(e=>stem+e),...extensions.map(e=>stem+'/index'+e)].filter(p=>tree.has(p));
    if(matches.length!==1||matches[0]!==expected) return analyses;
  }
  const blobs={};
  for (const path of [route,helper,factoryPath]) {
    const f=tree.get(path), sha=f?.blobSha??f?.sha;
    if(f?.type!=='blob'||!/^100(?:644|755)$/.test(f.mode)||!Number.isSafeInteger(f.bytes)||f.bytes<1||f.bytes>maxBytes
        ||!shaRe.test(sha||'')||analyses.get(path)?.blob!==sha) return analyses;
    if(path===factoryPath) continue;
    const code=readBlob(sha,path);
    if(typeof code!=='string') return analyses;
    blobs[path]={code,blob:sha};
  }
  const link=identify(blobs);
  if(!link||link.from!==source||link.httpCallerEvidence!==false||link.bucket!=='regulatory-documents') return analyses;
  const declared=[...analyses.values()].some(f=>f.kind==='sql'&&f.bucketsDefined?.some(bucket=>bucket.name===link.bucket));
  const usage=link.evidence.filter(e=>e.path===route&&e.role==='bucket-argument');
  if(!declared||usage.length!==1||link.evidence.some(e=>blobs[e.path]?.blob!==e.blob||!Number.isSafeInteger(e.line)||e.line<1)) return analyses;
  const current=analyses.get(route), updated=new Map(analyses);
  updated.set(route,{...current,dataOps:[...(current.dataOps??[]),{
    kind:'bucket',name:link.bucket,line:usage[0].line,source,relationEvidence:link.evidence.filter(e=>e!==usage[0]),
  }]});
  return updated;
}
