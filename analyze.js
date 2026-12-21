// Аналіз пози на пристрої (MediaPipe). Бібліотека й модель завантажуються один раз, фото нікуди не відправляються.
const LIB = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14';
const MODEL = 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task';
let loading;

function model() {
  loading ||= (async () => {
    const v = await import(`${LIB}/vision_bundle.mjs`);
    const files = await v.FilesetResolver.forVisionTasks(`${LIB}/wasm`);
    return v.PoseLandmarker.createFromOptions(files, {
      baseOptions: { modelAssetPath: MODEL }, runningMode: 'IMAGE', outputSegmentationMasks: true,
    });
  })().catch(e => { loading = undefined; throw e; });
  return loading;
}

const deg = r => r * 180 / Math.PI;
const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
// нахил лінії від горизонталі; додатне значення = права сторона людини нижче
const tilt = (right, left) => +deg(Math.atan2(right.y - left.y, Math.abs(right.x - left.x))).toFixed(1);

// ширина силуету в рядку y: суцільний відрізок навколо центру x
function widthAt(mask, w, h, x, y) {
  const row = Math.min(h - 1, Math.max(0, Math.round(y))) * w;
  let l = Math.round(x), r = l;
  if (!(mask[row + l] > .5)) return 0;
  while (l > 0 && mask[row + l - 1] > .5) l--;
  while (r < w - 1 && mask[row + r + 1] > .5) r++;
  return r - l + 1;
}

export async function analyzePhoto(img, side) {
  const res = (await model()).detect(img);
  const lm = res.landmarks[0];
  const m = res.segmentationMasks?.[0];
  try {
    if (!lm || [11, 12, 23, 24].some(i => lm[i].visibility < .5)) return null;
    const W = img.naturalWidth || img.width, H = img.naturalHeight || img.height;
    const p = lm.map(q => ({ x: q.x * W, y: q.y * H, v: q.visibility }));
    const sh = mid(p[11], p[12]), hip = mid(p[23], p[24]);
    if (side) {
      const i = p[7].v > p[8].v ? [7, 11, 23] : [8, 12, 24];
      const [ear, s, hp] = i.map(k => p[k]);
      return {
        'Голова вперед, °': +deg(Math.atan2(Math.abs(ear.x - s.x), Math.abs(s.y - ear.y))).toFixed(1),
        'Нахил корпуса, °': +deg(Math.atan2(Math.abs(s.x - hp.x), Math.abs(hp.y - s.y))).toFixed(1),
      };
    }
    const out = { 'Плечі (+ праве нижче), °': tilt(p[12], p[11]), 'Таз (+ правий нижче), °': tilt(p[24], p[23]) };
    if (m) {
      const data = m.getAsFloat32Array(), k = m.width / W;
      const at = t => widthAt(data, m.width, m.height, (sh.x + (hip.x - sh.x) * t) * k, (sh.y + (hip.y - sh.y) * t) * m.height / H);
      const shoulders = Math.abs(p[11].x - p[12].x) * k, waist = at(.7); // плечі по суглобах: силует захоплює руки
      if (shoulders && waist) {
        const torso = Math.hypot((sh.x - hip.x) * k, (sh.y - hip.y) * m.height / H);
        out['Талія / довжина корпуса'] = +(waist / torso).toFixed(2);
        out['Плечі / талія'] = +(shoulders / waist).toFixed(2);
      }
    }
    return out;
  } finally {
    res.segmentationMasks?.forEach(x => x.close());
  }
}

export const JOINTS = {
  knee: ['Коліно (присідання)', [[23, 25, 27], [24, 26, 28]]],
  elbow: ['Лікоть (віджимання)', [[11, 13, 15], [12, 14, 16]]],
  hip: ['Таз (нахил, планка)', [[11, 23, 25], [12, 24, 26]]],
};

// мінімальний і максимальний кут суглоба за відео; відео не зберігається
export async function analyzeVideo(file, joint, onProgress) {
  const pose = await model();
  const video = document.createElement('video');
  video.muted = true; video.playsInline = true; video.preload = 'auto';
  const url = URL.createObjectURL(file);
  const event = name => new Promise((res, rej) => {
    const timer = setTimeout(() => rej(new Error('Не вдалося прочитати відео.')), 10000);
    video.addEventListener(name, () => { clearTimeout(timer); res(); }, { once: true });
  });
  try {
    const loaded = event('loadeddata'); video.src = url; await loaded;
    const n = Math.min(90, Math.ceil(video.duration * 6)), angles = [];
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth; canvas.height = video.videoHeight;
    for (let i = 0; i < n; i++) {
      const seeked = event('seeked'); video.currentTime = (i + .5) * video.duration / n; await seeked;
      canvas.getContext('2d').drawImage(video, 0, 0);
      const res = pose.detect(canvas);
      res.segmentationMasks?.forEach(x => x.close());
      const lm = res.landmarks[0];
      if (lm) {
        const vis = t => Math.min(...t.map(k => lm[k].visibility));
        const best = JOINTS[joint][1].reduce((a, b) => vis(b) > vis(a) ? b : a);
        if (vis(best) > .5) {
          const [a, b, c] = best.map(k => ({ x: lm[k].x * canvas.width, y: lm[k].y * canvas.height }));
          let d = Math.abs(deg(Math.atan2(a.y - b.y, a.x - b.x) - Math.atan2(c.y - b.y, c.x - b.x)));
          angles.push(d > 180 ? 360 - d : d);
        }
      }
      onProgress(Math.round((i + 1) / n * 100));
    }
    return angles.length ? { min: Math.round(Math.min(...angles)), max: Math.round(Math.max(...angles)) } : null;
  } finally {
    URL.revokeObjectURL(url);
  }
}
