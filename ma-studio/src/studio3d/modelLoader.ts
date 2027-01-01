import * as THREE from "three";
import { STLLoader } from "three/examples/jsm/loaders/STLLoader.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";

const stlCache = new Map<string, Promise<THREE.BufferGeometry>>();
const gltfCache = new Map<string, Promise<THREE.Group>>();
const stlLoader = new STLLoader();
const gltfLoader = new GLTFLoader();

const TARGET_SIZE = 2.8;

export function resolveModelUrl(modelUrl: string, apiBase = "http://127.0.0.1:8000"): string {
  if (/^https?:\/\//i.test(modelUrl)) return modelUrl;
  const base = apiBase.replace(/\/+$/, "");
  const path = modelUrl.startsWith("/") ? modelUrl : `/${modelUrl}`;
  return `${base}${path}`;
}

function normalizeObject(obj: THREE.Object3D): THREE.Group {
  const wrapper = new THREE.Group();
  wrapper.name = "__imported_model__";
  wrapper.add(obj);

  // 1) Scale FIRST so offsets are scaled down too
  obj.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(obj);
  if (!box.isEmpty()) {
    const size = new THREE.Vector3();
    box.getSize(size);
    const maxDim = Math.max(size.x, size.y, size.z, 1e-4);
    // True 1:1 CAD scale: SolidWorks/CAD mm (>20) -> meters (*0.001), else keep meters (*1)
    const factor = maxDim > 20 ? 0.001 : 1.0;
    obj.scale.multiplyScalar(factor);

    // 2) Recompute bounds AFTER scaling, then center X/Z and rest bottom on Y = 0
    obj.updateMatrixWorld(true);
    const box2 = new THREE.Box3().setFromObject(obj);
    if (!box2.isEmpty()) {
      const center2 = new THREE.Vector3();
      box2.getCenter(center2);
      obj.position.x -= center2.x;
      obj.position.z -= center2.z;
      obj.position.y -= box2.min.y;
    }
  }

  wrapper.traverse((child) => {
    if ((child as THREE.Mesh).isMesh) {
      const m = child as THREE.Mesh;
      m.castShadow = true;
      m.receiveShadow = true;
    }
  });
  return wrapper;
}

function loadStl(url: string): Promise<THREE.BufferGeometry> {
  if (!stlCache.has(url)) {
    stlCache.set(
      url,
      new Promise((resolve, reject) => {
        stlLoader.load(
          url,
          (geom) => {
            geom.computeVertexNormals();
            resolve(geom);
          },
          undefined,
          reject
        );
      })
    );
  }
  return stlCache.get(url)!;
}

function loadGltf(url: string): Promise<THREE.Group> {
  if (!gltfCache.has(url)) {
    gltfCache.set(
      url,
      new Promise((resolve, reject) => {
        gltfLoader.load(url, (gltf) => resolve(gltf.scene), undefined, reject);
      })
    );
  }
  return gltfCache.get(url)!;
}

export function attachExternalModel(
  hostGroup: THREE.Group,
  modelUrl: string,
  apiBase = "http://127.0.0.1:8000",
  colorHex = 0x94a3b8
): void {
  const fullUrl = resolveModelUrl(modelUrl, apiBase);
  const ext = fullUrl.split("?")[0].toLowerCase();

  const ph = new THREE.Mesh(
    new THREE.BoxGeometry(0.8, 0.8, 0.8),
    new THREE.MeshBasicMaterial({ color: 0x38bdf8, wireframe: true })
  );
  ph.position.y = 0.4;
  ph.name = "__model_placeholder__";
  hostGroup.add(ph);

  const onReady = (modelObj: THREE.Object3D) => {
    hostGroup.remove(ph);
    ph.geometry.dispose();
    (ph.material as THREE.Material).dispose();
    const wrapped = normalizeObject(modelObj);
    wrapped.traverse((child) => {
      Object.assign(child.userData, hostGroup.userData);
    });
    hostGroup.add(wrapped);
  };

  const onFail = (err: unknown) => {
    console.error("[MA 3D] Model load failed:", fullUrl, err);
    (ph.material as THREE.MeshBasicMaterial).color.setHex(0xef4444);
  };

  if (ext.endsWith(".stl")) {
    loadStl(fullUrl)
      .then((geom) => {
        const mat = new THREE.MeshStandardMaterial({
          color: colorHex,
          metalness: 0.45,
          roughness: 0.4,
          side: THREE.DoubleSide,
        });
        onReady(new THREE.Mesh(geom.clone(), mat));
      })
      .catch(onFail);
  } else if (ext.endsWith(".glb") || ext.endsWith(".gltf")) {
    loadGltf(fullUrl)
      .then((scene) => onReady(scene.clone(true)))
      .catch(onFail);
  } else {
    onFail("Unsupported extension");
  }
}
