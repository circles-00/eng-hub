const folders =
  /(^|\/)(__(tests?|mocks?|snapshots?|fixtures?|e2e)__|tests?|e2e|cypress|testdata|test[-_](utils?|helpers?|data|fixtures?)|[\w.]+\.(unit)?tests?)\//i;

const names = [
  // JavaScript and TypeScript: total.test.ts, total.spec.tsx, login.cy.ts, app.e2e-spec.ts
  /[._-](test|tests|spec|cy|e2e|e2e-spec)\.([cm]?[jt]sx?|vue|svelte)$/i,
  /\.snap$/i,
  // Python: test_total.py, total_test.py, conftest.py
  /^(test_.*|.*_tests?|tests?|conftest)\.py$/i,
  // Go, Ruby, Elixir, Dart, Rust, C and C++: total_test.go, total_spec.rb
  /_(test|tests|spec|unittest)\.(go|rb|exs|dart|rs|c|cc|cpp|cxx)$/i,
  // Java, Kotlin, C#, Swift, PHP and others: TotalTest.java, TotalTests.cs, TotalSpec.kt
  /[a-z\d](Test|Tests|TestCase|Spec|IT)\.(java|kt|kts|groovy|scala|cs|fs|vb|swift|php|m|mm)$/,
];

/** Goes by the names that test tools look for, as a change doesn't say what a file is for. */
export function isTestFile(path: string): boolean {
  const name = path.slice(path.lastIndexOf('/') + 1);
  return folders.test(path) || names.some((pattern) => pattern.test(name));
}
