export async function resolve(specifier, context, nextResolve) {
  try {
    return await nextResolve(specifier, context);
  } catch (error) {
    if (specifier.startsWith(".") && error && error.code === "ERR_MODULE_NOT_FOUND") {
      try {
        return await nextResolve(`${specifier}.ts`, context);
      } catch {
        /* fall through to the original error */
      }
    }
    throw error;
  }
}
