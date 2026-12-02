/**
 * Test support only (nothing in the app imports this). Finds console calls that would print a caught
 * error, or something made from one, without going through describeError()/logError().
 *
 * It parses the source (so multi-line calls, template strings and aliases are seen) and reports:
 *  - console.log/info/warn/error/debug(...) whose arguments mention an error-like variable
 *    (a catch variable, the parameter of a .catch()/.then() callback, or a name such as err, error, e,
 *    reason, xxxErr, xxxError), including `${err}`, err.message, String(err), JSON.stringify(err);
 *  - the same through an alias (`const log = console.error`, `console.error.bind(console)`,
 *    `const { error } = console`);
 *  - a console method handed over as a callback (`.catch(console.error)`), which prints the raw error.
 * Anything inside describeError(...) is accepted.
 */
import ts from "typescript";

const CONSOLE_METHODS = new Set(["log", "info", "warn", "error", "debug", "trace"]);
const ERROR_NAME = /^(e|ex|err|error|exception|reason|\w*Err|\w*Error)$/;

export type ScanHit = { line: number; text: string; why: string };

function isConsoleMember(node: ts.Node): boolean {
  return ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "console" && CONSOLE_METHODS.has(node.name.text);
}

export function scanSource(code: string, fileName = "x.ts"): ScanHit[] {
  const sf = ts.createSourceFile(fileName, code, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TS);
  const aliases = new Set<string>();
  const errorNames = new Set<string>();
  const hits: ScanHit[] = [];

  // Pass 1: aliases of console methods and names that hold caught errors.
  const collect = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node)) {
      const init = node.initializer;
      if (ts.isIdentifier(node.name) && init) {
        const target = ts.isCallExpression(init) && ts.isPropertyAccessExpression(init.expression) && init.expression.name.text === "bind" ? init.expression.expression : init;
        if (isConsoleMember(target)) aliases.add(node.name.text);
      }
      if (ts.isObjectBindingPattern(node.name) && init && ts.isIdentifier(init) && init.text === "console") {
        for (const el of node.name.elements) if (ts.isIdentifier(el.name)) aliases.add(el.name.text);
      }
      if (ts.isIdentifier(node.name) && init && ts.isIdentifier(init) && aliases.has(init.text)) aliases.add(node.name.text);
    }
    if (ts.isCatchClause(node) && node.variableDeclaration && ts.isIdentifier(node.variableDeclaration.name)) errorNames.add(node.variableDeclaration.name.text);
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && ["catch", "then", "finally"].includes(node.expression.name.text)) {
      for (const arg of node.arguments) {
        if ((ts.isArrowFunction(arg) || ts.isFunctionExpression(arg)) && arg.parameters[0] && ts.isIdentifier(arg.parameters[0].name)) errorNames.add(arg.parameters[0].name.text);
      }
    }
    ts.forEachChild(node, collect);
  };
  collect(sf);

  const report = (node: ts.Node, why: string) => {
    const { line } = sf.getLineAndCharacterOfPosition(node.getStart());
    hits.push({ line: line + 1, text: node.getText().replace(/\s+/g, " ").slice(0, 120), why });
  };

  // Does this expression mention an error-like variable outside describeError(...)?
  const mentionsError = (node: ts.Node): ts.Node | null => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "describeError") return null;
    if (ts.isIdentifier(node) && (errorNames.has(node.text) || ERROR_NAME.test(node.text))) {
      const p = node.parent;
      const isPropertyName = p && ts.isPropertyAccessExpression(p) && p.name === node;
      const isKey = p && ts.isPropertyAssignment(p) && p.name === node;
      if (!isPropertyName && !isKey) return node;
    }
    let found: ts.Node | null = null;
    ts.forEachChild(node, (child) => { if (!found) found = mentionsError(child); });
    return found;
  };

  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node)) {
      const callee = node.expression;
      const isConsoleCall = isConsoleMember(callee) || (ts.isIdentifier(callee) && aliases.has(callee.text));
      if (isConsoleCall) {
        for (const arg of node.arguments) {
          const bad = mentionsError(arg);
          if (bad) { report(node, `prints an error value (${bad.getText()}) without describeError`); break; }
        }
      }
      // A console method passed as a callback prints whatever it is given, i.e. the raw error.
      for (const arg of node.arguments) {
        if (isConsoleMember(arg) || (ts.isIdentifier(arg) && aliases.has(arg.text))) report(node, "console method passed as a callback");
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return hits;
}
