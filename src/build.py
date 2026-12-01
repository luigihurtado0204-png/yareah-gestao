import base64, sys, os
sh=open('shell.html').read()
logo='data:image/jpeg;base64,'+base64.b64encode(open('logo.jpg','rb').read()).decode()
L=open('logic.js').read(); U=open('ui.js').read(); S=open('supa.js').read()
assert '</script' not in L+U+S
art=sh.replace('__LOGO__',logo).replace('__LOGIC__',L).replace('__UI__',U)
open('index.html','w').write(art)
url=os.environ.get('SB_URL','__SB_URL__'); key=os.environ.get('SB_KEY','__SB_KEY__')
lib=os.environ.get('SB_LIB','https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/dist/umd/supabase.min.js')
mark='<script>\n'+L[:60]
assert art.count(mark)==1
host=art.replace(mark, f'<script src="{lib}"></script>\n<script>\n'+S.replace('__SB_URL__',url).replace('__SB_KEY__',key)+'\n</script>\n'+mark,1)
assert 'window.YAUTH' in host
host=host.replace('<meta name="viewport"','<meta name="robots" content="noindex,nofollow">\n<meta name="viewport"',1)
os.makedirs('site',exist_ok=True); open('site/index.html','w').write(host); open('site/CNAME','w').write('yareah.com.br\n')
print(len(art),len(host))
