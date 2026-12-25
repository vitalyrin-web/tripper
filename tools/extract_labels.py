import re

s = open(r'E:\Projects\tripper\.wl_main.js', encoding='utf-8', errors='ignore').read()
vals = set()
# scan single and double quoted simple literals without escape handling
for q in ('"', "'"):
    start = 0
    while True:
        i = s.find(q, start)
        if i < 0:
            break
        j = s.find(q, i + 1)
        if j < 0:
            break
        v = s[i + 1:j]
        if 3 <= len(v) <= 90 and '\\' not in v:
            vals.add(v)
        start = j + 1

for kw in ['itinerar', 'budget', 'expense', 'packing', 'checklist', 'optimiz', 'flight', 'hotel',
           'reserv', 'place', 'guide', 'note', 'route', 'collabor', 'map', 'day', 'trip', 'booking',
           'cost', 'pack', 'todo', 'weather', 'photo', 'share', 'export', 'import']:
    matched = sorted(v for v in vals if kw in v.lower() and ' ' in v)
    print('\n==', kw, len([v for v in vals if kw in v.lower()]))
    print(' | '.join(matched[:20])[:900])

print('\n== API paths')
api = set(re.findall(r'/api/[A-Za-z0-9_/\-{}:.]+', s))
print('\n'.join(sorted(api)[:100]))
