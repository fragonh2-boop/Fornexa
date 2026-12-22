import ts from 'typescript';
const l='app/layout.tsx', m='public/manifest.webmanifest';
const findOnly=xs=>xs.length===1?xs[0]:null;
const has=(n,k)=>n.modifiers?.some(x=>x.kind===k);
function literalObjectProp(o,key){
  if(!o||!ts.isObjectLiteralExpression(o))return null;
  if(o.properties.some(p=>!p.name||ts.isComputedPropertyName(p.name)))return null;
  return findOnly(o.properties.filter(p=>ts.isPropertyAssignment(p)&&(ts.isIdentifier(p.name)||ts.isStringLiteral(p.name))&&p.name.text===key));
}
export function identifyPwa(blobs,paths){
  if(!paths.includes(m)||paths.some(p=>/^app\/(?:\([^/]+\)\/)*manifest\.(?:ts|js|json|webmanifest)$/.test(p)))return null;
  const root=findOnly(paths.filter(p=>/^app\/(?:\([^/]+\)\/)*page\.(?:ts|tsx|js|jsx)$|^pages\/index\.(?:ts|tsx|js|jsx)$/.test(p)));
  if(!root?.startsWith('app/')||![l,m,root].every(p=>blobs[p]))return null;
  const parse=p=>ts.createSourceFile(p,blobs[p].code,ts.ScriptTarget.Latest,true);
  const layout=parse(l), page=parse(root), manifest=ts.parseJsonText(m,blobs[m].code);
  if([layout,page,manifest].some(f=>f.parseDiagnostics?.length))return null;
  if(layout.statements.some(n=>ts.isFunctionDeclaration(n)&&n.name?.text==='generateMetadata'&&has(n,ts.SyntaxKind.ExportKeyword)))return null;
  const metadata=findOnly(layout.statements.filter(n=>ts.isVariableStatement(n)&&has(n,ts.SyntaxKind.ExportKeyword)&&(n.declarationList.flags&ts.NodeFlags.Const)).flatMap(n=>[...n.declarationList.declarations]).filter(n=>ts.isIdentifier(n.name)&&n.name.text==='metadata'));
  const decl=literalObjectProp(metadata?.initializer,'manifest');
  if(!decl||!ts.isStringLiteral(decl.initializer)||decl.initializer.text!=='/manifest.webmanifest')return null;
  let parsed;try{parsed=JSON.parse(blobs[m].code);}catch{return null;}
  if(parsed?.start_url!=='/'||(parsed.scope!==undefined&&parsed.scope!=='/'))return null;
  const start=literalObjectProp(manifest.statements[0]?.expression,'start_url');
  if(!start||!ts.isStringLiteral(start.initializer))return null;
  const target=findOnly(page.statements.filter(n=>ts.isFunctionDeclaration(n)&&has(n,ts.SyntaxKind.ExportKeyword)&&has(n,ts.SyntaxKind.DefaultKeyword)));
  if(!target)return null;
  const e=(sf,n,role)=>({path:sf.fileName,blob:blobs[sf.fileName].blob,line:sf.getLineAndCharacterOfPosition(n.getStart(sf)).line+1,role});
  return {kind:'pwa-entry-navigation',httpConsumer:false,launchPath:'/',links:[
    {from:l,to:m,kind:'manifest-reference',evidence:[e(layout,decl,'metadata')]},
    {from:m,to:root,kind:'pwa-start-navigation',evidence:[e(manifest,start,'start-url'),e(page,target,'declared-page')]},
  ]};
}
