import { defineConfig } from 'vitest/config';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import type { Plugin } from 'vite';

const configDirectory = dirname(fileURLToPath(import.meta.url));
const tsconfigPath = resolve(configDirectory, 'tsconfig.json');
const configFile = ts.readConfigFile(tsconfigPath, ts.sys.readFile);
if (configFile.error) {
  throw new Error(ts.flattenDiagnosticMessageText(configFile.error.messageText, '\n'));
}
const parsedTsconfig = ts.parseJsonConfigFileContent(configFile.config, ts.sys, configDirectory);

const decoratorMetadataPlugin: Plugin = {
  name: 'api-e2e-decorator-metadata',
  enforce: 'pre',
  transform(source, id) {
    const path = id.split('?')[0] ?? id;
    if (!path.endsWith('.ts') || !/(?:\/src\/|\/test\/)/.test(path)) return null;

    const result = ts.transpileModule(source, {
      fileName: path,
      compilerOptions: {
        ...parsedTsconfig.options,
        noEmit: false,
        module: ts.ModuleKind.ESNext,
        moduleResolution: ts.ModuleResolutionKind.Bundler,
        emitDecoratorMetadata: true,
        experimentalDecorators: true,
        sourceMap: true,
        inlineSources: true,
      },
      reportDiagnostics: true,
    });
    const diagnostic = result.diagnostics?.find(
      (entry) => entry.category === ts.DiagnosticCategory.Error,
    );
    if (diagnostic) {
      throw new Error(ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'));
    }

    return {
      code: result.outputText,
      map: result.sourceMapText ?? undefined,
    };
  },
};

export default defineConfig({
  resolve: { tsconfigPaths: true },
  plugins: [decoratorMetadataPlugin],
  test: {
    globals: true,
    root: './',
    include: ['**/*.e2e-spec.ts'],
    setupFiles: ['./test/setup.ts'],
    fileParallelism: false,
    testTimeout: 15_000,
  },
});
