// Nạp một Supabase Edge Function (Deno) trong Node và trả về hàm xử lý request của nó.
import { registerHooks } from 'node:module';

registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith('npm:@supabase/supabase-js')) {
      return { url: new URL('./fake-supabase.mjs', import.meta.url).href, shortCircuit: true };
    }
    return next(specifier, context);
  },
});

export async function loadFunction(name, env) {
  let handler;
  globalThis.Deno = { env: { get: (key) => env[key] }, serve: (fn) => { handler = fn; } };
  await import(`../supabase/functions/${name}/index.ts`);
  return handler;
}
