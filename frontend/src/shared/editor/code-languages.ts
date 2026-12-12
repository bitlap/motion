import type { LanguageFn } from 'highlight.js'

type GrammarLoader = () => Promise<{ default: LanguageFn }>

export type CodeLanguage = { id: string; label: string; aliases: string[]; load?: GrammarLoader }

function language(id: string, label: string, aliases: string[], load?: GrammarLoader): CodeLanguage {
  return { id, label, aliases, load }
}

export const codeLanguages = [
  language('', '纯文本', ['plain text', 'plaintext', 'plain', 'text', 'txt']),
  language('python', 'Python', ['py', 'gyp'], () => import('highlight.js/lib/languages/python')),
  language('javascript', 'JavaScript', ['js', 'jsx', 'mjs', 'cjs', 'node', 'flow'], () => import('highlight.js/lib/languages/javascript')),
  language('typescript', 'TypeScript', ['ts', 'tsx', 'mts', 'cts'], () => import('highlight.js/lib/languages/typescript')),
  language('json', 'JSON', ['jsonc'], () => import('highlight.js/lib/languages/json')),
  language('bash', 'Bash', ['sh', 'zsh'], () => import('highlight.js/lib/languages/bash')),
  language('sql', 'SQL', ['postgresql', 'postgres', 'mysql', 'sqlite'], () => import('highlight.js/lib/languages/sql')),
  language('yaml', 'YAML', ['yml'], () => import('highlight.js/lib/languages/yaml')),
  language('arduino', 'Arduino', ['ino'], () => import('highlight.js/lib/languages/arduino')),
  language('basic', 'BASIC', [], () => import('highlight.js/lib/languages/basic')),
  language('c', 'C', ['h'], () => import('highlight.js/lib/languages/c')),
  language('csharp', 'C#', ['c#', 'cs'], () => import('highlight.js/lib/languages/csharp')),
  language('cpp', 'C++', ['c++', 'hpp', 'cxx', 'cc'], () => import('highlight.js/lib/languages/cpp')),
  language('cmake', 'CMake', [], () => import('highlight.js/lib/languages/cmake')),
  language('clojure', 'Clojure', ['clj', 'cljs'], () => import('highlight.js/lib/languages/clojure')),
  language('coffeescript', 'CoffeeScript', ['coffee'], () => import('highlight.js/lib/languages/coffeescript')),
  language('css', 'CSS', [], () => import('highlight.js/lib/languages/css')),
  language('dart', 'Dart', [], () => import('highlight.js/lib/languages/dart')),
  language('diff', 'Diff', ['patch'], () => import('highlight.js/lib/languages/diff')),
  language('dockerfile', 'Dockerfile', ['docker'], () => import('highlight.js/lib/languages/dockerfile')),
  language('elixir', 'Elixir', ['ex', 'exs'], () => import('highlight.js/lib/languages/elixir')),
  language('elm', 'Elm', [], () => import('highlight.js/lib/languages/elm')),
  language('erlang', 'Erlang', ['erl'], () => import('highlight.js/lib/languages/erlang')),
  language('fsharp', 'F#', ['f#', 'fs', 'fsx'], () => import('highlight.js/lib/languages/fsharp')),
  language('fortran', 'Fortran', ['f90', 'f95'], () => import('highlight.js/lib/languages/fortran')),
  language('gherkin', 'Gherkin', ['feature'], () => import('highlight.js/lib/languages/gherkin')),
  language('glsl', 'GLSL', [], () => import('highlight.js/lib/languages/glsl')),
  language('go', 'Go', ['golang'], () => import('highlight.js/lib/languages/go')),
  language('graphql', 'GraphQL', ['gql'], () => import('highlight.js/lib/languages/graphql')),
  language('groovy', 'Groovy', ['gradle'], () => import('highlight.js/lib/languages/groovy')),
  language('haskell', 'Haskell', ['hs'], () => import('highlight.js/lib/languages/haskell')),
  language('html', 'HTML', ['markup', 'xhtml', 'svg'], () => import('highlight.js/lib/languages/xml')),
  language('ini', 'INI / TOML', ['toml', 'cfg'], () => import('highlight.js/lib/languages/ini')),
  language('java', 'Java', [], () => import('highlight.js/lib/languages/java')),
  language('julia', 'Julia', ['jl'], () => import('highlight.js/lib/languages/julia')),
  language('kotlin', 'Kotlin', ['kt', 'kts'], () => import('highlight.js/lib/languages/kotlin')),
  language('latex', 'LaTeX', ['tex'], () => import('highlight.js/lib/languages/latex')),
  language('less', 'Less', [], () => import('highlight.js/lib/languages/less')),
  language('lisp', 'Lisp', ['cl', 'elisp'], () => import('highlight.js/lib/languages/lisp')),
  language('livescript', 'LiveScript', ['ls'], () => import('highlight.js/lib/languages/livescript')),
  language('lua', 'Lua', [], () => import('highlight.js/lib/languages/lua')),
  language('makefile', 'Makefile', ['make', 'mk'], () => import('highlight.js/lib/languages/makefile')),
  language('markdown', 'Markdown', ['md', 'gfm'], () => import('highlight.js/lib/languages/markdown')),
  language('matlab', 'MATLAB', ['octave'], () => import('highlight.js/lib/languages/matlab')),
  language('nginx', 'Nginx', [], () => import('highlight.js/lib/languages/nginx')),
  language('nix', 'Nix', [], () => import('highlight.js/lib/languages/nix')),
  language('objectivec', 'Objective-C', ['objective-c', 'objc', 'obj-c'], () => import('highlight.js/lib/languages/objectivec')),
  language('ocaml', 'OCaml', ['ml', 'mli'], () => import('highlight.js/lib/languages/ocaml')),
  language('pascal', 'Pascal', ['delphi', 'dpr', 'pas'], () => import('highlight.js/lib/languages/delphi')),
  language('perl', 'Perl', ['pl', 'pm'], () => import('highlight.js/lib/languages/perl')),
  language('php', 'PHP', [], () => import('highlight.js/lib/languages/php')),
  language('powershell', 'PowerShell', ['ps', 'ps1', 'pwsh'], () => import('highlight.js/lib/languages/powershell')),
  language('prolog', 'Prolog', [], () => import('highlight.js/lib/languages/prolog')),
  language('protobuf', 'Protocol Buffers', ['proto'], () => import('highlight.js/lib/languages/protobuf')),
  language('r', 'R', ['rscript'], () => import('highlight.js/lib/languages/r')),
  language('ruby', 'Ruby', ['rb'], () => import('highlight.js/lib/languages/ruby')),
  language('rust', 'Rust', ['rs'], () => import('highlight.js/lib/languages/rust')),
  language('scala', 'Scala', [], () => import('highlight.js/lib/languages/scala')),
  language('scheme', 'Scheme', ['scm'], () => import('highlight.js/lib/languages/scheme')),
  language('scss', 'SCSS', ['sass'], () => import('highlight.js/lib/languages/scss')),
  language('shell', 'Shell Session', ['console', 'shell-session'], () => import('highlight.js/lib/languages/shell')),
  language('swift', 'Swift', [], () => import('highlight.js/lib/languages/swift')),
  language('vbnet', 'Visual Basic .NET', ['vb.net', 'vb', 'visual basic'], () => import('highlight.js/lib/languages/vbnet')),
  language('verilog', 'Verilog', ['systemverilog', 'sv'], () => import('highlight.js/lib/languages/verilog')),
  language('vhdl', 'VHDL', [], () => import('highlight.js/lib/languages/vhdl')),
  language('wasm', 'WebAssembly', ['webassembly', 'wat'], () => import('highlight.js/lib/languages/wasm')),
  language('xml', 'XML', ['rss', 'xsd', 'xsl'], () => import('highlight.js/lib/languages/xml')),
]

const byName = new Map(codeLanguages.flatMap(option =>
  [option.id, option.label, ...option.aliases].map(name => [name.toLowerCase(), option] as const),
))

export function findCodeLanguage(value = '') {
  return byName.get(value.trim().toLowerCase())
}

const registered = new Map<string, Promise<typeof import('highlight.js/lib/core').default>>()

export async function highlightCode(source: string, option?: CodeLanguage): Promise<string | undefined> {
  if (!option?.load || !source || source.length > 60_000) return
  let engine = registered.get(option.id)
  if (!engine) {
    engine = Promise.all([import('highlight.js/lib/core'), option.load()]).then(([core, grammar]) => {
      core.default.registerLanguage(option.id, grammar.default)
      return core.default
    }).catch(error => {
      registered.delete(option.id)
      throw error
    })
    registered.set(option.id, engine)
  }
  return (await engine).highlight(source, { language: option.id, ignoreIllegals: true }).value
}
