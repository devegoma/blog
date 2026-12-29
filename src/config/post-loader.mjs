const digestForcingReparseOnNextDevStart = undefined;

function keepDataForValidationWithoutCompiling(entry) {
    return {
        ...entry,
        deferredRender: false,
        assetImports: [],
        imageImports: [],
        rendered: undefined,
        digest: digestForcingReparseOnNextDevStart,
    };
}

/**
 * @param {import("astro/loaders").Loader} loader
 * @returns {import("astro/loaders").Loader}
 */
export function postLoader(loader) {
    return {
        ...loader,
        name: "posts-with-draft-previews",
        async load(context) {
            await loader.load(context);
            const isDevServer = Boolean(context.watcher);
            if (isDevServer) return;
            for (const entry of context.store.values()) {
                if (entry.data.draft === false) continue;
                context.store.set(keepDataForValidationWithoutCompiling(entry));
            }
        },
    };
}
