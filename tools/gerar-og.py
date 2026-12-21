# Gera o og.png (imagem da prévia do link no WhatsApp/Discord), 1200x630.
# Uso: python3 tools/gerar-og.py  (precisa de Pillow e fonte Noto Sans)
from PIL import Image, ImageDraw, ImageFont
W,H=1200,630
img=Image.new('RGB',(W,H),(10,10,11))
d=ImageDraw.Draw(img)
# red accent bar left and bottom line
d.rectangle([0,0,18,H],fill=(224,30,38))
d.rectangle([0,H-10,W,H],fill=(224,30,38))
# subtle card outline
d.rounded_rectangle([70,70,W-70,H-70],radius=28,outline=(38,38,42),width=3)
bold='/usr/share/fonts/truetype/noto/NotoSans-Bold.ttf'
reg='/usr/share/fonts/truetype/noto/NotoSans-Regular.ttf'
def center(text,y,font,fill):
    bbox=d.textbbox((0,0),text,font=font)
    w=bbox[2]-bbox[0]
    d.text(((W-w)/2,y),text,font=font,fill=fill)
# badge
badge='MINECRAFT BEDROCK'
f=ImageFont.truetype(bold,30)
bbox=d.textbbox((0,0),badge,font=f); bw=bbox[2]-bbox[0]+56
x=(W-bw)/2
d.rounded_rectangle([x,120,x+bw,178],radius=29,fill=(42,14,16),outline=(224,30,38),width=2)
center(badge,132,f,(255,107,115))
center('H7 Server Link',215,ImageFont.truetype(bold,92),(242,242,242))
center('Entre direto no servidor pelo link',340,ImageFont.truetype(reg,42),(168,168,173))
center('Toque, abra o Minecraft e jogue',400,ImageFont.truetype(reg,42),(168,168,173))
img.save('og.png',optimize=True)
print('ok')
