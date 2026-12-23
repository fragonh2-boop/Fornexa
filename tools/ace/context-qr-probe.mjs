import ts from 'typescript';
const web='app/dashboard/viajes/[id]/MobileAccessPanel.tsx', native='mobile-driver/RootApp.tsx', config='mobile-driver/app.json', pkg='mobile-driver/package.json', entry='mobile-driver/index.js';
export const qrSourcePaths=Object.freeze([web,native,config,pkg,entry]);
// An alternate platform source or directory can change which module the extensionless import resolves to.
export const nativeRootAlternative=path=>path!==native&&/^mobile-driver\/RootApp(?:[./]|$)/.test(path);
const has=(ns,p)=>ns.filter(p);
function all(node,p,out=[]){if(p(node))out.push(node);ts.forEachChild(node,n=>{all(n,p,out);});return out;}
const member=(n,name)=>ts.isPropertyAccessExpression(n)&&n.name.text===name;
const str=(n,value)=>n&&ts.isStringLiteral(n)&&n.text===value;
const one=a=>a.length===1?a[0]:null;
const fact=(sf,n,role,blob)=>({path:sf.fileName,blob,line:sf.getLineAndCharacterOfPosition(n.getStart(sf)).line+1,role});
function imported(sf,pkg,name){
  const imports=has(sf.statements,n=>ts.isImportDeclaration(n)&&str(n.moduleSpecifier,pkg)&&!n.importClause?.isTypeOnly);
  return one(imports.flatMap(n=>name?(n.importClause?.namedBindings?.elements??[]).filter(e=>!e.isTypeOnly&&(e.propertyName??e.name).text===name).map(e=>e.name):n.importClause?.name?[n.importClause.name]:[]));
}
export function identify(blobs){
  let scheme, main;
  try {scheme=JSON.parse(blobs[config].code)?.expo?.scheme;main=JSON.parse(blobs[pkg].code)?.main;} catch{return null;}
  if(main!=='index.js')return null;
  const packageAst=ts.parseJsonText(pkg,blobs[pkg].code), packageRoot=packageAst.statements[0]?.expression;
  const mainProp=packageRoot&&ts.isObjectLiteralExpression(packageRoot)?one(packageRoot.properties.filter(n=>ts.isPropertyAssignment(n)&&str(n.name,'main'))):null;
  if(!mainProp||!str(mainProp.initializer,main))return null;
  if(typeof scheme!=='string'||!/^[a-z][a-z0-9+.-]*$/.test(scheme)||['http','https','tel','mailto'].includes(scheme))return null;
  const cfg=ts.parseJsonText(config,blobs[config].code);const schemeProp=one(all(cfg,n=>ts.isPropertyAssignment(n)&&str(n.name,'scheme')&&str(n.initializer,scheme)));
  if(!schemeProp)return null;
  const opts={noLib:true,noResolve:true,allowJs:true,jsx:ts.JsxEmit.Preserve}, host=ts.createCompilerHost(opts);
  host.getSourceFile=(name,lang)=>blobs[name]?ts.createSourceFile(name,blobs[name].code,lang,true):undefined;
  const program=ts.createProgram([web,native,entry],opts,host), c=program.getTypeChecker();
  const w=program.getSourceFile(web), d=program.getSourceFile(native), boot=program.getSourceFile(entry);
  if(!w||!d||!boot||program.getSyntacticDiagnostics().length)return null;
  const same=(a,b)=>{if(!a||!b||!ts.isIdentifier(a)||!ts.isIdentifier(b))return false;const x=c.getSymbolAtLocation(a);return x&&x===c.getSymbolAtLocation(b);};
  // Only certify the actual, simple bootstrap shape: two imports and one top-level
  // registration of the imported default component. Any alternative stays unverified.
  const register=imported(boot,'expo','registerRootComponent'), rootImport=imported(boot,'./RootApp');
  const registration=boot.statements.length===3&&boot.statements.slice(0,2).every(ts.isImportDeclaration)&&ts.isExpressionStatement(boot.statements[2])?boot.statements[2].expression:null;
  if(!register||!rootImport||!registration||!ts.isCallExpression(registration)||!same(registration.expression,register)||registration.arguments.length!==1||!same(registration.arguments[0],rootImport))return null;
  const qr=imported(w,'qrcode'), linking=imported(d,'react-native','Linking');
  const wEffect=imported(w,'react','useEffect'), dEffect=imported(d,'react','useEffect');
  if(!qr||!linking||!wEffect||!dEffect)return null;
  const effects=(body,symbol)=>body.statements.flatMap(n=>ts.isExpressionStatement(n)&&ts.isCallExpression(n.expression)&&same(n.expression.expression,symbol)&&n.expression.arguments[0]&&ts.isArrowFunction(n.expression.arguments[0])&&ts.isBlock(n.expression.arguments[0].body)?[n.expression.arguments[0].body]:[]);
  const f=one(has(w.statements,n=>ts.isFunctionDeclaration(n)&&n.name?.text==='mobileAccessLink'));
  const r=f?.body?.statements?.length===1?f.body.statements[0]:null;
  const t=r&&ts.isReturnStatement(r)?r.expression:null;
  if(!t||!ts.isTemplateExpression(t)||t.head.text!==scheme+'://trip/'||t.templateSpans.length!==1||t.templateSpans[0].literal.text!==''||!same(t.templateSpans[0].expression,f.parameters[0]?.name))return null;
  const panel=one(has(w.statements,n=>ts.isFunctionDeclaration(n)&&n.name?.text==='MobileAccessPanel'));
  if(!panel?.body)return null;
  const qrUse=one(effects(panel.body,wEffect).flatMap(body=>all(body,n=>ts.isCallExpression(n)&&member(n.expression,'toDataURL')&&same(n.expression.expression,qr)&&n.arguments[0]&&ts.isCallExpression(n.arguments[0])&&same(n.arguments[0].expression,f.name))));
  const root=one(has(d.statements,n=>ts.isFunctionDeclaration(n)&&n.name?.text==='RootApp'));
  const parser=one(has(d.statements,n=>ts.isFunctionDeclaration(n)&&n.name?.text==='tripTokenFromUrl'));
  if(!qrUse||!root?.body||!parser?.body||!root.modifiers?.some(m=>m.kind===ts.SyntaxKind.DefaultKeyword)||!root.modifiers?.some(m=>m.kind===ts.SyntaxKind.ExportKeyword))return null;
  const url=one(all(parser.body,n=>ts.isVariableDeclaration(n)&&n.initializer&&ts.isNewExpression(n.initializer)&&ts.isIdentifier(n.initializer.expression)&&n.initializer.expression.text==='URL'&&same(n.initializer.arguments?.[0],parser.parameters[0]?.name)));
  if(!url)return null;
  const guard=one(all(parser.body,n=>ts.isIfStatement(n)&&ts.isBinaryExpression(n.expression)&&n.expression.operatorToken.kind===ts.SyntaxKind.ExclamationEqualsEqualsToken&&member(n.expression.left,'protocol')&&same(n.expression.left.expression,url.name)&&str(n.expression.right,scheme+':')&&ts.isReturnStatement(n.thenStatement)&&str(n.thenStatement.expression,'')));
  const subscriberEffect=one(effects(root.body,dEffect).filter(body=>body.statements.some(n=>ts.isFunctionDeclaration(n)&&n.name?.text==='openUrl')));
  const receive=subscriberEffect&&one(has(subscriberEffect.statements,n=>ts.isFunctionDeclaration(n)&&n.name?.text==='openUrl'));
  if(!guard||!receive?.body)return null;
  const consume=one(all(receive.body,n=>ts.isCallExpression(n)&&same(n.expression,parser.name)&&same(n.arguments[0],receive.parameters[0]?.name)));
  if(!consume)return null;
  const listeners=all(subscriberEffect,n=>{
    if(!ts.isCallExpression(n))return false;
    const e=n.expression;
    if(member(e,'then')&&ts.isCallExpression(e.expression)&&member(e.expression.expression,'getInitialURL'))return same(e.expression.expression.expression,linking)&&same(n.arguments[0],receive.name);
    if(!member(e,'addEventListener')||!same(e.expression,linking)||!str(n.arguments[0],'url'))return false;
    const callback=n.arguments[1];
    if(!callback||!ts.isArrowFunction(callback)||!ts.isCallExpression(callback.body)||!same(callback.body.expression,receive.name))return false;
    const element=callback.parameters[0]?.name;
    return element&&ts.isObjectBindingPattern(element)&&element.elements.some(x=>(x.propertyName??x.name).getText(d)==='url'&&same(callback.body.arguments[0],x.name));
  });
  if(!listeners.length)return null;
  return {kind:'native-navigation',httpConsumer:false,from:web,to:native,evidence:[
    fact(packageAst,mainProp,'mobile-main',blobs[pkg].blob),fact(boot,rootImport,'root-import',blobs[entry].blob),fact(boot,registration,'root-registration',blobs[entry].blob),fact(cfg,schemeProp,'scheme',blobs[config].blob),fact(w,t,'link',blobs[web].blob),fact(w,qrUse,'qr',blobs[web].blob),fact(d,guard,'protocol',blobs[native].blob),fact(d,consume,'parse',blobs[native].blob),...listeners.map(n=>fact(d,n,'listen',blobs[native].blob))
  ]};
}
