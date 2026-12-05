# 打包 ./extension 的内容到 ../x-gif-extension.zip (manifest.json 位于 zip 根)
import zipfile, os
root = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
ext = os.path.join(root, 'extension')
out = os.path.join(root, 'x-gif-extension.zip')
with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED) as z:
    for d, _, fs in os.walk(ext):
        for f in sorted(fs):
            p = os.path.join(d, f)
            z.write(p, os.path.relpath(p, ext))
print('wrote', out)
