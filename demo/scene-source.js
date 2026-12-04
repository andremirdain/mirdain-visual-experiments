import * as THREE from 'three';
export async function mountScene(host) {
  const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, powerPreference: 'low-power' });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.setClearColor(0x010403, 1);
  renderer.domElement.setAttribute('aria-hidden', 'true');
  host.append(renderer.domElement);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(37, 1, .1, 500);
  camera.position.set(100, 86, 112); camera.lookAt(0, 19, 0);
  scene.add(new THREE.HemisphereLight(0xe9eeeb, 0x293330, 2.1));
  const light = new THREE.DirectionalLight(0xffffff, 2.6); light.position.set(-35, 85, 70); scene.add(light);
  const rim = new THREE.DirectionalLight(0xd5e5df, 1.4); rim.position.set(40, 45, -55); scene.add(rim);
  const plate = new THREE.Mesh(new THREE.BoxGeometry(100, 1, 100), new THREE.MeshStandardMaterial({ color:0x070b0a, roughness:1 }));
  plate.position.y = -1; scene.add(plate);
  const grid = new THREE.GridHelper(100, 10, 0x4b5651, 0x2e3b35); grid.position.y = -.45; scene.add(grid);
  const [meta, data] = await Promise.all([
    fetch(new URL('benchy.json', import.meta.url)).then(r=>{if(!r.ok)throw Error('Model metadata');return r.json();}),
    fetch(new URL('benchy.bin', import.meta.url)).then(r=>{if(!r.ok)throw Error('Model geometry');return r.arrayBuffer();})
  ]);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.BufferAttribute(new Float32Array(data,0,meta.vertices*3),3));
  geometry.setIndex(new THREE.BufferAttribute(new Uint32Array(data,meta.vertices*12),1)); geometry.computeVertexNormals();
  const uniforms = { sweep:{value:-1}, layers:{value:.85}, preview:{value:0} };
  const material = new THREE.MeshStandardMaterial({color:0xe0e4e2,roughness:.82,metalness:0});
  material.onBeforeCompile = shader => {
    shader.uniforms.sdSweep=uniforms.sweep; shader.uniforms.sdLayers=uniforms.layers; shader.uniforms.sdPreview=uniforms.preview;
    shader.vertexShader='varying vec3 sdPosition;\n'+shader.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\nsdPosition=position;');
    shader.fragmentShader='varying vec3 sdPosition; uniform float sdSweep; uniform float sdLayers; uniform float sdPreview;\n'+shader.fragmentShader;
    shader.fragmentShader=shader.fragmentShader.replace('#include <color_fragment>',`#include <color_fragment>
      float done=1.-smoothstep(sdSweep-.3,sdSweep+.3,sdPosition.y);
      float band=abs(fract(sdPosition.y/sdLayers)-.5);
      float line=smoothstep(.27,.42,band);
      vec3 sliced=mix(vec3(.72,.15,.59),vec3(.12,.018,.095),line*.86);
      diffuseColor.rgb=mix(diffuseColor.rgb,sliced,done*sdPreview);
      float edge=exp(-pow((sdPosition.y-sdSweep)/.45,2.));
      diffuseColor.rgb+=edge*vec3(.11,.035,.08)*sdPreview;
    `);
  };
  const boat = new THREE.Mesh(geometry,material); boat.rotation.y=-.35; scene.add(boat);
  let visible=true;
  const target=new THREE.Vector3(0,19,0);
  const orbit=new THREE.Spherical().setFromVector3(camera.position.clone().sub(target));
  const initialOrbit=orbit.clone();
  const pointers=new Map();
  let gesture=null;
  const previousTouchAction=host.style.touchAction;
  host.style.touchAction='none';
  host.style.cursor='grab';
  function render(){if(visible)renderer.render(scene,camera);}
  function updateCamera(){camera.position.setFromSpherical(orbit).add(target);camera.lookAt(target);camera.updateMatrixWorld();render();}
  function zoom(factor){orbit.radius=THREE.MathUtils.clamp(orbit.radius*factor,85,300);updateCamera();}
  function beginGesture(){
    const values=[...pointers.values()];
    if(values.length>1){gesture={type:'pinch',distance:Math.hypot(values[0].x-values[1].x,values[0].y-values[1].y)};return;}
    if(!values.length){gesture=null;host.style.cursor='grab';return;}
    const p=values[0];
    gesture={type:'orbit',x:p.x,y:p.y};
  }
  function pointerDown(event){
    if(event.button!==0)return;
    event.preventDefault();host.dataset.pointerFocus='';host.focus({preventScroll:true});
    pointers.set(event.pointerId,{x:event.clientX,y:event.clientY});
    host.setPointerCapture(event.pointerId);host.style.cursor='grabbing';beginGesture();
  }
  function pointerMove(event){
    if(!pointers.has(event.pointerId))return;
    event.preventDefault();pointers.set(event.pointerId,{x:event.clientX,y:event.clientY});
    if(gesture?.type==='pinch'){
      const values=[...pointers.values()];if(values.length<2)return;
      const distance=Math.hypot(values[0].x-values[1].x,values[0].y-values[1].y);
      if(distance>0&&gesture.distance>0)zoom(gesture.distance/distance);
      gesture.distance=distance;return;
    }
    if(gesture){
      orbit.theta-=(event.clientX-gesture.x)*.008;
      orbit.phi=THREE.MathUtils.clamp(orbit.phi-(event.clientY-gesture.y)*.008,.18,Math.PI/2-.08);
      gesture.x=event.clientX;gesture.y=event.clientY;updateCamera();
    }
  }
  function pointerEnd(event){pointers.delete(event.pointerId);beginGesture();}
  function keydown(event){
    delete host.dataset.pointerFocus;
    const key=event.key;
    if(!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','+','=','-','_','Home'].includes(key))return;
    event.preventDefault();
    if(key==='Home'){orbit.copy(initialOrbit);updateCamera();return;}
    if(key==='+'||key==='='){zoom(.92);return;}
    if(key==='-'||key==='_'){zoom(1.08);return;}
    const dx=key==='ArrowLeft'?-1:key==='ArrowRight'?1:0;
    const dy=key==='ArrowUp'?-1:key==='ArrowDown'?1:0;
    orbit.theta-=dx*.10;orbit.phi=THREE.MathUtils.clamp(orbit.phi+dy*.07,.18,Math.PI/2-.08);updateCamera();
  }
  const listeners=[['pointerdown',pointerDown],['pointermove',pointerMove],['pointerup',pointerEnd],['pointercancel',pointerEnd],['lostpointercapture',pointerEnd],['keydown',keydown]];
  listeners.forEach(([name,handler])=>host.addEventListener(name,handler,{passive:false}));
  function resize(){const {width,height}=host.getBoundingClientRect();if(!width||!height)return;renderer.setSize(width,height,false);camera.aspect=width/height;camera.updateProjectionMatrix();updateCamera();}
  const observer=new ResizeObserver(resize);observer.observe(host);resize();
  return {
    set({progress=0, sliced=false, fine=false, layerHeight}){uniforms.preview.value=sliced?1:0;uniforms.sweep.value=progress*50;uniforms.layers.value=Number.isFinite(layerHeight)?Math.max(.3,layerHeight*3.5):(fine?.42:.7);render();},
    visible(value){visible=value;if(value)render();},
    dispose(){listeners.forEach(([name,handler])=>host.removeEventListener(name,handler));pointers.clear();host.style.touchAction=previousTouchAction;host.style.cursor='';observer.disconnect();geometry.dispose();material.dispose();plate.geometry.dispose();plate.material.dispose();grid.geometry.dispose();grid.material.dispose();renderer.dispose();renderer.domElement.remove();}
  };
}
