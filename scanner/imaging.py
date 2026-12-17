"""Cover detection, perspective correction and lossless insert splitting."""
from io import BytesIO
import math
import warnings
import cv2
import numpy as np
from PIL import Image, ImageOps

Image.MAX_IMAGE_PIXELS = 50_000_000


def read_image(contents, kind="insert"):
    with warnings.catch_warnings():
        warnings.simplefilter('error', Image.DecompressionBombWarning)
        with Image.open(BytesIO(contents)) as source:
            if source.format not in {'JPEG', 'PNG', 'TIFF', 'WEBP', 'BMP'}:
                raise ValueError('Choose a JPEG, PNG, TIFF, WebP or BMP scan, rather than a PDF.')
            image = ImageOps.exif_transpose(source).convert('RGB')
            if max(image.size) < 200 or min(image.size) < (20 if kind == 'spine' else 200):
                raise ValueError('This image is too small. Scan the full insert at 300 dpi or higher.')
            if kind == 'insert' and image.height > image.width:
                image = image.transpose(Image.Transpose.ROTATE_90)
            return image


def ordered(points):
    points = np.asarray(points, dtype=np.float32)
    # Sort around the centre, then start at the top-left. Unlike sum/difference
    # indexing, this never returns the same corner twice on a rotated rectangle.
    centre = points.mean(axis=0)
    points = points[np.argsort(np.arctan2(points[:, 1] - centre[1], points[:, 0] - centre[0]))]
    return np.roll(points, -int(np.argmin(points.sum(axis=1))), axis=0)


def detect(image, kind="insert"):
    small = image.copy()
    small.thumbnail((1500, 1500))
    rgb = np.asarray(small)
    height, width = rgb.shape[:2]
    blurred = cv2.GaussianBlur(rgb, (5, 5), 0)
    frame = np.concatenate([blurred[:8].reshape(-1, 3), blurred[-8:].reshape(-1, 3), blurred[:, :8].reshape(-1, 3), blurred[:, -8:].reshape(-1, 3)])
    background = np.median(frame, axis=0)
    distance = np.max(np.abs(blurred.astype(float) - background), axis=2)
    foreground = (distance > 25).astype(np.uint8) * 255
    foreground = cv2.morphologyEx(foreground, cv2.MORPH_CLOSE, np.ones((17, 17), np.uint8))
    edges = cv2.Canny(cv2.cvtColor(blurred, cv2.COLOR_RGB2GRAY), 40, 120)
    edges = cv2.morphologyEx(edges, cv2.MORPH_CLOSE, np.ones((7, 7), np.uint8))
    candidates = []
    for mask in (foreground, edges):
        contours, _ = cv2.findContours(mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        for contour in contours:
            area = cv2.contourArea(contour)
            if area < width * height * (.003 if kind == 'spine' else .12):
                continue
            hull = cv2.convexHull(contour)
            polygon = cv2.approxPolyDP(hull, .025 * cv2.arcLength(hull, True), True)
            corners = polygon.reshape(4, 2) if len(polygon) == 4 else cv2.boxPoints(cv2.minAreaRect(hull))
            corners = ordered(corners)
            lengths = [np.linalg.norm(corners[(i + 1) % 4] - corners[i]) for i in range(4)]
            ratio = max(lengths) / max(1, min(lengths))
            if not ((3 < ratio < 40) if kind == 'spine' else ((1 < ratio < 2.5) if kind == 'cover' else (1.35 < ratio < 2.5))):
                continue
            box_area = abs(cv2.contourArea(corners))
            fill = min(1, area / max(1, box_area))
            near_edge = bool(np.any(corners[:, 0] < 2) or np.any(corners[:, 1] < 2) or np.any(corners[:, 0] > width - 3) or np.any(corners[:, 1] > height - 3))
            score = area / (width * height) * fill * (0.7 if near_edge else 1)
            candidates.append((score, corners, fill, near_edge))
    if not candidates:
        return {'corners': [[.01, .01], [.99, .01], [.99, .99], [.01, .99]], 'confidence': 'check', 'message': 'Edges were unclear. Place the four handles around the closed spine, then crop.' if kind == 'spine' else 'Edges were unclear. Place the four handles on the insert corners, then crop. A contrasting sheet behind the insert helps.'}
    _, corners, fill, near_edge = max(candidates, key=lambda item: item[0])
    points = np.clip(corners / [width, height], 0, 1).tolist()
    confident = fill > .86 and not near_edge
    return {'corners': points, 'confidence': 'detected' if confident else 'check', 'message': ('Closed spine found. Check all four corners.' if kind == 'spine' else 'Insert edges found. Check all four corners before cropping.') if confident else 'Suggested crop — check the corners carefully before continuing.'}


def rectify(image, points, kind="insert"):
    points = np.asarray(points, dtype=np.float32)
    if points.shape != (4, 2) or not np.all(np.isfinite(points)) or np.any(points < 0) or np.any(points > 1):
        raise ValueError('Place all four corners inside the scan.')
    pixels = points * [image.width - 1, image.height - 1]
    contour = pixels.astype(np.float32)
    if not cv2.isContourConvex(contour.reshape(-1, 1, 2)):
        raise ValueError('The crop corners cross over. Keep them in order around the insert.')
    if abs(cv2.contourArea(contour)) < image.width * image.height * (.0001 if kind == 'spine' else .03):
        raise ValueError('The crop is too small. Move the corners to the outer edges of the insert.')
    tl, tr, br, bl = pixels
    width = round(max(np.linalg.norm(tr - tl), np.linalg.norm(br - bl)))
    height = round(max(np.linalg.norm(bl - tl), np.linalg.norm(br - tr)))
    if min(width, height) < (20 if kind == 'spine' else 100) or width * height > 50_000_000:
        raise ValueError('Choose a larger, rectangular insert crop.')
    destination = np.float32([[0, 0], [width - 1, 0], [width - 1, height - 1], [0, height - 1]])
    matrix = cv2.getPerspectiveTransform(pixels.astype(np.float32), destination)
    result = cv2.warpPerspective(np.asarray(image), matrix, (width, height), flags=cv2.INTER_CUBIC, borderMode=cv2.BORDER_REPLICATE)
    result = Image.fromarray(result)
    if (kind == 'spine' and result.width > result.height) or (kind == 'insert' and result.height > result.width):
        result = result.transpose(Image.Transpose.ROTATE_90)
    return result


def split_insert(image, left, right, front='right'):
    if not (math.isfinite(left) and math.isfinite(right) and .2 <= left < right <= .8 and .005 <= right - left <= .18):
        raise ValueError('Set two separate spine boundaries near the middle of the insert.')
    if front not in ('left', 'right'):
        raise ValueError('Choose which side contains the front cover.')
    x1, x2 = round(image.width * left), round(image.width * right)
    pieces = {'back': image.crop((0, 0, x1, image.height)), 'spine': image.crop((x1, 0, x2, image.height)), 'cover': image.crop((x2, 0, image.width, image.height))}
    if front == 'left':
        pieces['cover'], pieces['back'] = pieces['back'], pieces['cover']
    return pieces


def web_image(image, target, bounds, quality=86):
    result = image.copy()
    result.thumbnail(bounds, Image.Resampling.LANCZOS)
    result.save(target, 'WEBP', quality=quality, method=4)
    return result.size
