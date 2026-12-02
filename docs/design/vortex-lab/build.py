# Inlines vortex.js into the gallery page: python3 build.py -> gallery.html (artifact body) and preview.html (local)
src = open('gallery.src.html').read().replace('/*__VORTEX__*/', open('vortex.js').read())
open('gallery.html', 'w').write(src)
open('preview.html', 'w').write('<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><style>body{margin:0}</style></head><body>' + src + '</body></html>')
