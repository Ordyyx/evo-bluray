"""Run with: python -m unittest discover -s scanner -p 'test_*.py' -v"""
from io import BytesIO
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import cv2
import numpy as np
from PIL import Image, ImageDraw
from imaging import detect, read_image, rectify, split_insert
import app as studio


def synthetic_insert():
    insert = Image.new('RGB', (1365, 745), '#366478')
    draw = ImageDraw.Draw(insert)
    draw.rectangle((648, 0, 718, 744), fill='#e3bf72')
    draw.rectangle((719, 0, 1364, 744), fill='#973d49')
    draw.text((90, 90), 'BACK — SYNTHETIC TEST INSERT', fill='white')
    draw.text((810, 100), 'FRONT — SYNTHETIC TEST INSERT', fill='white')
    return insert


def tilted_scan():
    insert = synthetic_insert()
    canvas = Image.new('RGB', (1800, 1300), '#eeeeea')
    turned = insert.rotate(7, expand=True, fillcolor='#eeeeea', resample=Image.Resampling.BICUBIC)
    canvas.paste(turned, ((1800-turned.width)//2, (1300-turned.height)//2))
    return canvas


def closed_spine_scan():
    spine=Image.new('RGB',(120,1400),'#147548')
    draw=ImageDraw.Draw(spine)
    draw.rectangle((20,30,100,110),fill='#efcf86')
    draw.rectangle((30,350,90,950),fill='#283b8b')
    bed=Image.new('RGB',(1800,2000),'#eeeeea')
    spine=spine.rotate(3,expand=True,fillcolor='#eeeeea',resample=Image.Resampling.BICUBIC)
    bed.paste(spine,((1800-spine.width)//2,(2000-spine.height)//2))
    return bed


class ImagingTests(unittest.TestCase):
    def test_detect_and_straighten_tilted_insert(self):
        scan = tilted_scan()
        found = detect(scan)
        self.assertEqual(found['confidence'], 'detected')
        crop = rectify(scan, found['corners'])
        self.assertAlmostEqual(crop.width/crop.height,1365/745,delta=.05)
        self.assertLess(abs(crop.width-1365),25)
        self.assertLess(abs(crop.height-745),25)

    def test_perspective_correction(self):
        insert = synthetic_insert()
        target = np.float32([[130,180],[1580,80],[1510,1050],[200,1090]])
        source = np.float32([[0,0],[1364,0],[1364,744],[0,744]])
        warp=cv2.getPerspectiveTransform(source,target)
        scan=Image.fromarray(cv2.warpPerspective(np.asarray(insert),warp,(1800,1300),borderValue=(245,245,245)))
        found=detect(scan)
        crop=rectify(scan,found['corners'])
        self.assertGreater(crop.width,crop.height)
        # Right and left panels must retain their identities after correction.
        self.assertGreater(crop.getpixel((crop.width*3//4,crop.height//2))[0],100)
        self.assertGreater(crop.getpixel((crop.width//4,crop.height//2))[2],90)

    def test_white_scan_requires_review(self):
        self.assertEqual(detect(Image.new('RGB',(1500,1000),'white'))['confidence'],'check')

    def test_detect_and_crop_closed_spine_without_landscape_rotation(self):
        scan=closed_spine_scan()
        found=detect(scan,'spine')
        self.assertEqual(found['confidence'],'detected')
        result=rectify(scan,found['corners'],'spine')
        self.assertLess(result.width,result.height)
        self.assertAlmostEqual(result.width/result.height,120/1400,delta=.015)
        source=BytesIO();Image.new('RGB',(80,1200),'red').save(source,'PNG')
        loaded=read_image(source.getvalue(),'spine')
        self.assertEqual(loaded.size,(80,1200))

    def test_precise_split_and_front_side(self):
        image=synthetic_insert()
        parts=split_insert(image,648/1365,719/1365,'right')
        self.assertEqual(parts['spine'].width,71)
        self.assertEqual(parts['cover'].getpixel((300,300)),(151,61,73))
        swapped=split_insert(image,648/1365,719/1365,'left')
        self.assertEqual(swapped['cover'].getpixel((300,300)),(54,100,120))
        self.assertEqual(sum(part.width for part in parts.values()),image.width)

    def test_reject_crossed_corners_and_invalid_split(self):
        with self.assertRaises(ValueError):
            rectify(synthetic_insert(),[[0,0],[1,1],[1,0],[0,1]])
        with self.assertRaises(ValueError):
            split_insert(synthetic_insert(),.6,.4)
        with self.assertRaises(ValueError):
            split_insert(synthetic_insert(),float('nan'),.5)


class WorkflowTests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory()
        self.root=Path(self.temp.name)
        for name in ('jobs','inbox','backups'): (self.root/name).mkdir()
        data={'films':[{'id':'example','title':'Test film','poster':'assets/old.webp','year':2020,'genres':[],'formats':['Blu-ray'],'status':'owned'}]}
        (self.root/'collection.json').write_text(json.dumps(data))
        self.patchers=[patch.object(studio,name,value) for name,value in {'ROOT':self.root,'JOBS':self.root/'jobs','INBOX':self.root/'inbox','BACKUPS':self.root/'backups'}.items()]
        for patcher in self.patchers:patcher.start()
        self.client=studio.app.test_client()
        self.headers={'X-Scan-Token':studio.TOKEN,'Origin':'http://localhost'}

    def tearDown(self):
        for patcher in self.patchers:patcher.stop()
        self.temp.cleanup()

    def upload(self):
        buf=BytesIO();tilted_scan().save(buf,'PNG');contents=buf.getvalue()
        response=self.client.post('/api/upload',data={'scan':(BytesIO(contents),'scan.png')},headers=self.headers)
        self.assertEqual(response.status_code,200,response.get_json())
        return response.get_json(),contents

    def test_complete_workflow_preserves_source_and_backs_up(self):
        job,contents=self.upload()
        response=self.client.post(f"/api/jobs/{job['job']}/crop",json={'corners':job['corners']},headers=self.headers)
        self.assertEqual(response.status_code,200,response.get_json())
        before=(self.root/'collection.json').read_bytes()
        response=self.client.post(f"/api/jobs/{job['job']}/save",json={'film':'example','left':.4745,'right':.5255,'front':'right'},headers=self.headers)
        self.assertEqual(response.status_code,200,response.get_json())
        saved=response.get_json()
        self.assertEqual(Path(saved['archive']).read_bytes(),contents)
        self.assertEqual(Path(saved['backup']).read_bytes(),before)
        film=json.loads((self.root/'collection.json').read_text())['films'][0]
        self.assertGreater(film['posterAspect'],.8)
        for key in ('poster','spine','backCover','wraparound'):
            with Image.open(self.root/film[key]) as image:self.assertGreater(image.width,10)
        self.assertTrue(saved['files']['spine'].endswith('.webp'))

    def test_box_set_scan_keeps_individual_movie_artwork(self):
        collection=self.root/'collection.json'
        data=json.loads(collection.read_text())
        data['films'].append({'id':'box','title':'Test movie collection','type':'Box Set','filmIds':['example'],'poster':''})
        collection.write_text(json.dumps(data))
        config=self.client.get('/api/config').get_json()
        self.assertTrue(any(film['id']=='box' for film in config['films']))
        job,_=self.upload()
        response=self.client.post(f"/api/jobs/{job['job']}/crop",json={'corners':job['corners']},headers=self.headers)
        self.assertEqual(response.status_code,200)
        response=self.client.post(f"/api/jobs/{job['job']}/save",json={'film':'box','left':.4745,'right':.5255,'front':'right'},headers=self.headers)
        self.assertEqual(response.status_code,200,response.get_json())
        saved=json.loads(collection.read_text())['films']
        self.assertEqual(saved[0]['poster'],'assets/old.webp')
        self.assertEqual(saved[1]['filmIds'],['example'])
        self.assertTrue(saved[1]['poster'].startswith('assets/scans/'))

    def prepare_closed_spine(self):
        buffer=BytesIO();closed_spine_scan().save(buffer,'PNG');contents=buffer.getvalue()
        response=self.client.post('/api/upload',data={'scan':(BytesIO(contents),'closed-spine.png'),'kind':'spine'},headers=self.headers)
        self.assertEqual(response.status_code,200,response.get_json())
        job=response.get_json()
        response=self.client.post(f"/api/jobs/{job['job']}/crop",json={'corners':job['corners']},headers=self.headers)
        self.assertEqual(response.status_code,200,response.get_json())
        return job,contents

    def test_steelbook_requires_two_scans_and_uses_only_the_closed_spine(self):
        opened,open_bytes=self.upload()
        self.client.post(f"/api/jobs/{opened['job']}/crop",json={'corners':opened['corners']},headers=self.headers)
        before=(self.root/'collection.json').read_bytes()
        payload={'film':'example','left':.47,'right':.53,'front':'right','mode':'steelbook'}
        response=self.client.post(f"/api/jobs/{opened['job']}/save",json=payload,headers=self.headers)
        self.assertEqual(response.status_code,400)
        self.assertEqual((self.root/'collection.json').read_bytes(),before)
        self.assertFalse((self.root/'assets').exists())
        payload['spineJob']=opened['job']
        self.assertEqual(self.client.post(f"/api/jobs/{opened['job']}/save",json=payload,headers=self.headers).status_code,400)
        closed,closed_bytes=self.prepare_closed_spine()
        payload['spineJob']=closed['job']
        response=self.client.post(f"/api/jobs/{opened['job']}/save",json=payload,headers=self.headers)
        self.assertEqual(response.status_code,200,response.get_json())
        result=response.get_json()
        self.assertEqual([Path(p).read_bytes() for p in result['originals']],[open_bytes,closed_bytes])
        film=json.loads((self.root/'collection.json').read_text())['films'][0]
        self.assertEqual(film['caseType'],'steelbook')
        self.assertEqual(film['spineSource'],'closed-case')
        with Image.open(self.root/film['spine']) as image:
            self.assertLess(image.width/image.height,.11)
            self.assertEqual(film['spineAspect'],image.width/image.height)
            # Green belongs to the closed scan; the open insert's spine is gold.
            pixel=image.getpixel((image.width//2,image.height//5))
            self.assertGreater(pixel[1],pixel[0]+30)
        with Image.open(self.root/film['poster']) as image:
            pixel=image.getpixel((image.width//2,image.height//2))
            self.assertGreater(pixel[0],pixel[1]+30)

    def test_steelbook_rejects_a_duplicate_open_scan_as_scan_two(self):
        opened,contents=self.upload()
        self.client.post(f"/api/jobs/{opened['job']}/crop",json={'corners':opened['corners']},headers=self.headers)
        duplicate=self.client.post('/api/upload',data={'scan':(BytesIO(contents),'duplicate.png'),'kind':'spine'},headers=self.headers).get_json()
        response=self.client.post(f"/api/jobs/{opened['job']}/save",json={'film':'example','left':.47,'right':.53,'mode':'steelbook','spineJob':duplicate['job']},headers=self.headers)
        self.assertEqual(response.status_code,400)
        self.assertIn('different scan',response.get_json()['error'])

    def test_cardboard_uses_whole_portrait_cover_and_separate_spine(self):
        collection=self.root/'collection.json'
        data=json.loads(collection.read_text())
        data['films'][0].update(backCover='assets/existing-back.webp',wraparound='assets/existing-wrap.webp')
        collection.write_text(json.dumps(data))
        cover=Image.new('RGB',(600,900),'#a02a31')
        ImageDraw.Draw(cover).rectangle((0,0,599,80),fill='#1454bd')
        buffer=BytesIO();cover.save(buffer,'PNG');original=buffer.getvalue()
        uploaded=self.client.post('/api/upload',data={'scan':(BytesIO(original),'front.png'),'kind':'cover'},headers=self.headers).get_json()
        self.assertEqual(uploaded['size'],[600,900])
        cropped=self.client.post(f"/api/jobs/{uploaded['job']}/crop",json={'corners':[[0,0],[1,0],[1,1],[0,1]]},headers=self.headers)
        self.assertEqual(cropped.status_code,200)
        before=collection.read_bytes()
        payload={'film':'example','mode':'cardboard'}
        endpoint=f"/api/jobs/{uploaded['job']}/save"
        self.assertEqual(self.client.post(endpoint,json=payload,headers=self.headers).status_code,400)
        self.assertEqual(collection.read_bytes(),before)
        self.assertFalse((self.root/'assets').exists())
        duplicate=self.client.post('/api/upload',data={'scan':(BytesIO(original),'duplicate.png'),'kind':'spine'},headers=self.headers).get_json()
        payload['spineJob']=duplicate['job']
        self.assertEqual(self.client.post(endpoint,json=payload,headers=self.headers).status_code,400)
        spine,spine_bytes=self.prepare_closed_spine();payload['spineJob']=spine['job']
        response=self.client.post(endpoint,json=payload,headers=self.headers)
        self.assertEqual(response.status_code,200,response.get_json())
        result=response.get_json()
        self.assertEqual(set(result['files']),{'cover','spine'})
        self.assertEqual([Path(p).read_bytes() for p in result['originals']],[original,spine_bytes])
        film=json.loads(collection.read_text())['films'][0]
        self.assertTrue(film['spineFullHeight'])
        self.assertEqual(film['caseType'],'cardboard')
        self.assertEqual(film['backCover'],'assets/existing-back.webp')
        self.assertEqual(film['wraparound'],'assets/existing-wrap.webp')
        with Image.open(self.root/film['poster']) as image:
            self.assertAlmostEqual(image.width/image.height,600/900,delta=.01)
            self.assertGreater(image.getpixel((image.width//2,20))[2],150)
        self.assertEqual({p.name for p in (self.root/film['poster']).parent.iterdir()},{'cover.webp','spine.webp'})

    def test_reject_foreign_origins_and_missing_token(self):
        self.assertEqual(self.client.post('/api/upload').status_code,403)
        self.assertEqual(self.client.post('/api/upload',headers={'X-Scan-Token':studio.TOKEN,'Origin':'https://example.com'}).status_code,403)
        self.assertEqual(self.client.get('/api/config',headers={'Host':'example.com'}).status_code,403)

    def test_invalid_upload_leaves_collection_unchanged(self):
        before=(self.root/'collection.json').read_bytes()
        result=self.client.post('/api/upload',data={'scan':(BytesIO(b'not an image'),'fake.png')},headers=self.headers)
        self.assertEqual(result.status_code,400)
        self.assertEqual((self.root/'collection.json').read_bytes(),before)

    def test_shelf_editor_only_lists_physical_owned_cases_and_saves_layout(self):
        collection=self.root/'collection.json'
        data=json.loads(collection.read_text())
        data['films'] += [dict(id='box',title='Collection',status='owned',filmIds=['example'],shelfOrder=1),dict(id='next',title='Next case',status='owned',shelfOrder=2),dict(id='wish',title='Wishlist film',status='wishlist',shelfOrder=3)]
        collection.write_text(json.dumps(data)); before=collection.read_bytes()
        layout=self.root/'shelf-layout.json'
        layout.write_text(json.dumps({'standardCasesPerShelf':11,'columns':2,'breakAfter':[]})); original=layout.read_bytes()
        result=self.client.get('/api/shelf-layout').get_json()
        self.assertEqual([case['id'] for case in result['cases']],['box','next'])
        for ends in [['example'],['wish'],['next','box'],['box','box'],['missing']]:
            response=self.client.post('/api/shelf-layout',json={'breakAfter':ends},headers=self.headers)
            self.assertEqual(response.status_code,400)
            self.assertEqual(layout.read_bytes(),original)
        response=self.client.post('/api/shelf-layout',json={'breakAfter':['box','next']},headers=self.headers)
        self.assertEqual(response.status_code,200,response.get_json())
        saved=json.loads(layout.read_text())
        self.assertEqual(saved,{'standardCasesPerShelf':11,'columns':2,'breakAfter':['box','next']})
        self.assertEqual(collection.read_bytes(),before)
        backups=list((self.root/'backups').glob('*-shelf-layout.json'))
        self.assertEqual(len(backups),1)
        self.assertEqual(backups[0].read_bytes(),original)

    def test_add_movie_after_a_collection_and_promote_wishlist_without_duplicates(self):
        collection=self.root/'collection.json'
        data=json.loads(collection.read_text())
        data['films'] += [dict(id='box',title='Box',status='owned',filmIds=['example'],shelfOrder=1),dict(id='next',title='Next',status='owned',shelfOrder=2)]
        collection.write_text(json.dumps(data)); before=collection.read_bytes()
        content=dict(title='New film',releaseDate=946684800000,duration=7200,genres=[{'name':'Drama'}],rating={'displayName':'15'},description='A test film.',url='https://tv.apple.com/gb/movie/new/umc.cmc.test123')
        with patch.object(studio,'movie_details',return_value=content),patch.object(studio,'cache_artwork',return_value=[]) as artwork:
            response=self.client.post('/api/movies',json={'id':'umc.cmc.test123','after':'example'},headers=self.headers)
            self.assertEqual(response.status_code,400)
            self.assertEqual(collection.read_bytes(),before)
            response=self.client.post('/api/movies',json={'id':'umc.cmc.test123','after':'box','year':2001,'format':'4K UHD','packaging':'cardboard'},headers=self.headers)
            self.assertEqual(response.status_code,200,response.get_json())
            ident=response.get_json()['id']
            self.assertEqual([f['id'] for f in studio.shelf_cases()],['box',ident,'next'])
            film=next(f for f in json.loads(collection.read_text())['films'] if f['id']==ident)
            self.assertEqual(film['year'],2001)
            self.assertEqual(film['runtime'],120)
            self.assertEqual(film['formats'],['4K UHD'])
            self.assertTrue(film['spineFullHeight'])
            self.assertEqual(self.client.post('/api/movies',json={'id':'umc.cmc.test123','after':'box'},headers=self.headers).status_code,400)
            self.assertEqual(artwork.call_count,1)
            data=json.loads(collection.read_text())
            data['films'].append(dict(id='wish',title='New wishlist film',year=2000,status='wishlist',poster='assets/existing.webp',catalogId='umc.cmc.wish123'))
            collection.write_text(json.dumps(data))
            response=self.client.post('/api/movies',json={'id':'umc.cmc.wish123','after':''},headers=self.headers)
            self.assertEqual(response.status_code,200,response.get_json())
            self.assertEqual(response.get_json()['id'],'wish')
            self.assertEqual(studio.shelf_cases()[0]['id'],'wish')
            films=json.loads(collection.read_text())['films']
            self.assertEqual(len([f for f in films if f['id']=='wish']),1)
            self.assertEqual(next(f for f in films if f['id']=='wish')['poster'],'assets/existing.webp')


if __name__=='__main__':unittest.main()
