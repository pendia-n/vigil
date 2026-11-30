import * as THREE from 'three';
import { letterCopy } from './letter-copy.js';

function createQuill(canvas, host) {
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: 'low-power' });
  } catch {
    canvas.hidden = true;
    return { draw() {}, dispose() {} };
  }
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(0, 1, 1, 0, 0.1, 1000);
  camera.position.z = 200;
  scene.add(new THREE.AmbientLight(0xffffff, 2.6));
  const light = new THREE.DirectionalLight(0xffe8ca, 3);
  light.position.set(-50, 80, 120);
  scene.add(light);
  const quill = new THREE.Group();
  const feather = new THREE.Shape();
  feather.moveTo(0, 12);
  feather.bezierCurveTo(-44, 35, -71, 94, -44, 143);
  feather.bezierCurveTo(-18, 123, 1, 73, 0, 12);
  const geometry = new THREE.ExtrudeGeometry(feather, { depth: 1.5, bevelEnabled: true, bevelSize: 0.8, bevelThickness: 0.5, bevelSegments: 2, steps: 1 });
  const material = new THREE.MeshStandardMaterial({ color: 0xd5b5d4, roughness: 0.55, metalness: 0.15, side: THREE.DoubleSide });
  quill.add(new THREE.Mesh(geometry, material));
  const gold = new THREE.MeshStandardMaterial({ color: 0xc69b58, roughness: 0.3, metalness: 0.6 });
  const shaftCurve = new THREE.QuadraticBezierCurve3(new THREE.Vector3(0, 5, 3), new THREE.Vector3(-6, 61, 4), new THREE.Vector3(-44, 140, 2));
  quill.add(new THREE.Mesh(new THREE.TubeGeometry(shaftCurve, 24, 0.65, 6, false), gold));
  const nib = new THREE.Shape();
  nib.moveTo(0, 0); nib.lineTo(-3, 15); nib.lineTo(4, 13); nib.closePath();
  const nibMesh = new THREE.Mesh(new THREE.ShapeGeometry(nib), gold);
  nibMesh.position.z = 4;
  quill.add(nibMesh);
  const barbMaterial = new THREE.LineBasicMaterial({ color: 0x806481, transparent: true, opacity: 0.35 });
  for (let i = 0; i < 12; i++) {
    const y = 27 + i * 8;
    const x = -0.0022 * y * y;
    const points = [new THREE.Vector3(x - 16, y - 5, 3), new THREE.Vector3(x, y + 6, 3), new THREE.Vector3(x + 12, y + 22, 3)];
    quill.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(points), barbMaterial));
  }
  scene.add(quill);
  let width = 0;
  let height = 0;
  return {
    draw(x, y, time) {
      if (width !== host.clientWidth || height !== host.clientHeight) {
        width = host.clientWidth; height = host.clientHeight;
        renderer.setSize(width, height, false);
        camera.right = width; camera.top = height; camera.updateProjectionMatrix();
      }
      quill.scale.setScalar(width < 400 ? 0.6 : 0.85);
      quill.position.set(x, height - y, 0);
      quill.rotation.z = -0.08 + Math.sin(time / 130) * 0.035;
      quill.rotation.y = Math.sin(time / 350) * 0.15;
      renderer.render(scene, camera);
    },
    dispose() {
      scene.traverse(object => { object.geometry?.dispose(); });
      material.dispose(); gold.dispose(); barbMaterial.dispose();
      renderer.dispose(); renderer.forceContextLoss();
    }
  };
}

export function mountLetter(root, options = {}) {
  const copy = letterCopy(options);
  root.classList.add('vigil-letter');
  root.innerHTML = `<div class="letter-heading"><p class="letter-status"></p><h1></h1></div>
    <article class="letter-paper"><div class="letter-letterhead"><span>VIGIL</span><span>A little note for you</span></div>
    <div class="letter-accessible"></div><div class="letter-writing" aria-hidden="true"></div>
    <canvas class="letter-quill" aria-hidden="true"></canvas><div class="letter-seal" aria-hidden="true">V</div></article>
    <div class="letter-actions"><button class="letter-skip" type="button">Read the whole letter</button><button class="letter-close" type="button"></button></div>`;
  root.querySelector('h1').textContent = copy.title;
  root.querySelector('.letter-status').textContent = copy.status;
  const close = root.querySelector('.letter-close');
  close.textContent = options.closeLabel || 'Back to Vigil';
  const accessible = root.querySelector('.letter-accessible');
  accessible.textContent = copy.paragraphs.join('\n\n');
  const writing = root.querySelector('.letter-writing');
  const characters = [];
  for (const [index, text] of copy.paragraphs.entries()) {
    const paragraph = document.createElement('p');
    if (index === 0) paragraph.className = 'letter-greeting';
    if (index === copy.paragraphs.length - 1) paragraph.className = 'letter-signature';
    // Keep words intact while revealing individual characters.
    for (const word of text.split(/(\s+)/)) {
      const wrapper = document.createElement('span');
      wrapper.className = /\S/.test(word) ? 'letter-word' : 'letter-space';
      for (const character of Array.from(word)) {
        const span = document.createElement('span'); span.textContent = character;
        span.className = 'letter-character'; wrapper.append(span); characters.push(span);
      }
      paragraph.append(wrapper);
    }
    writing.append(paragraph);
  }
  const paper = root.querySelector('.letter-paper');
  const canvas = root.querySelector('canvas');
  const skip = root.querySelector('.letter-skip');
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  let quill;
  let frame;
  let start;
  let written = 0;
  let disposed = false;
  function finish() {
    cancelAnimationFrame(frame);
    root.classList.add('letter-finished');
    characters.forEach(character => character.classList.add('is-written'));
    canvas.hidden = true; skip.hidden = true;
    quill?.dispose(); quill = null;
  }
  function animate(time) {
    if (disposed) return;
    start ??= time;
    const count = Math.min(characters.length, Math.floor((time - start) / 8));
    while (written < count) characters[written++].classList.add('is-written');
    if (written >= characters.length) { finish(); return; }
    const character = characters[Math.max(0, written - 1)].getBoundingClientRect();
    const bounds = paper.getBoundingClientRect();
    quill?.draw(character.right - bounds.left, character.bottom - bounds.top - 5, time);
    frame = requestAnimationFrame(animate);
  }
  const handleMotion = () => { if (reducedMotion.matches) finish(); };
  reducedMotion.addEventListener('change', handleMotion);
  skip.addEventListener('click', finish);
  close.addEventListener('click', () => options.onClose?.());
  if (reducedMotion.matches) finish();
  else {
    document.fonts.ready.then(() => {
      if (disposed || root.classList.contains('letter-finished')) return;
      quill = createQuill(canvas, paper);
      frame = requestAnimationFrame(animate);
    });
  }
  return () => {
    disposed = true; cancelAnimationFrame(frame); quill?.dispose();
    reducedMotion.removeEventListener('change', handleMotion);
    root.replaceChildren(); root.classList.remove('vigil-letter', 'letter-finished');
  };
}
