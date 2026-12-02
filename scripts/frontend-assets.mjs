import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import validation from '@cyclonedx/cyclonedx-library/Validation';

const root = fileURLToPath(new URL('../', import.meta.url));

async function validate(text) {
    const bom = JSON.parse(text);
    const validator = new validation.JsonValidator(bom.specVersion);
    const errors = await validator.validate(text);
    if (errors) {
        throw new Error(JSON.stringify(errors, null, 2));
    }
}

if (process.argv[2] === '--validate-sbom') {
    await validate(await readFile(process.argv[3], 'utf8'));
} else {
    const dashboard = resolve(process.argv[2] ?? '.');
    const vendor = join(dashboard, 'vendor');
    const assets = {
        'bootstrap/bootstrap.min.css': 'bootstrap/dist/css/bootstrap.min.css',
        'bootstrap/bootstrap.min.css.map': 'bootstrap/dist/css/bootstrap.min.css.map',
        'bootstrap/bootstrap.min.js': 'bootstrap/dist/js/bootstrap.min.js',
        'bootstrap/bootstrap.min.js.map': 'bootstrap/dist/js/bootstrap.min.js.map',
        'bootstrap/LICENSE.txt': 'bootstrap/LICENSE',
        'popper/popper.min.js': '@popperjs/core/dist/umd/popper.min.js',
        'popper/popper.min.js.map': '@popperjs/core/dist/umd/popper.min.js.map',
        'popper/LICENSE.txt': '@popperjs/core/LICENSE.md',
        'bootstrap-icons/bootstrap-icons.css': 'bootstrap-icons/font/bootstrap-icons.css',
        'bootstrap-icons/fonts/bootstrap-icons.woff2': 'bootstrap-icons/font/fonts/bootstrap-icons.woff2',
        'bootstrap-icons/fonts/bootstrap-icons.woff': 'bootstrap-icons/font/fonts/bootstrap-icons.woff',
        'bootstrap-icons/LICENSE.txt': 'bootstrap-icons/LICENSE',
        'sortablejs/Sortable.min.js': 'sortablejs/Sortable.min.js',
        'sortablejs/LICENSE.txt': 'sortablejs/LICENSE',
    };

    for (const [target, source] of Object.entries(assets)) {
        const destination = join(vendor, target);
        await mkdir(dirname(destination), { recursive: true });
        await copyFile(join(root, 'node_modules', source), destination);
    }

    const iconCss = await readFile(join(vendor, 'bootstrap-icons/bootstrap-icons.css'), 'utf8');
    const icons = new Set(Array.from(iconCss.matchAll(/\.(bi-[\w-]+)::before\b/g), match => match[1]));
    for (const file of ['index.html', 'info.html', 'js/follow.js', 'js/ui.js']) {
        const source = await readFile(join(dashboard, file), 'utf8');
        for (const [, icon] of source.matchAll(/\b(bi-[\w-]+)\b/g)) {
            if (!icons.has(icon)) throw new Error(`${file}: Bootstrap icon ${icon} is missing`);
        }
    }

    const bom = JSON.parse(execFileSync('npm', ['sbom', '--sbom-format=cyclonedx', '--omit=dev'], {
        cwd: root,
        encoding: 'utf8',
    }));
    const font = await readFile(join(dashboard, 'css/fonts/inter-tight-latin.woff2'));
    const fontHash = createHash('sha256').update(font).digest('hex');
    const fontRef = `inter-tight@${fontHash}`;
    bom.metadata.component.name = 'fedipol-frontend';
    bom.metadata.component.type = 'application';
    bom.components.push({
        type: 'file',
        'bom-ref': fontRef,
        name: 'Inter Tight (Latin subset)',
        hashes: [{ alg: 'SHA-256', content: fontHash }],
        licenses: [{ license: { id: 'OFL-1.1' } }],
    });
    const rootRef = bom.metadata.component['bom-ref'];
    bom.dependencies.find(dependency => dependency.ref === rootRef).dependsOn.push(fontRef);
    bom.dependencies.push({ ref: fontRef, dependsOn: [] });
    const text = JSON.stringify(bom, null, 2) + '\n';
    await validate(text);
    await writeFile(join(vendor, 'frontend.cdx.json'), text);
}
