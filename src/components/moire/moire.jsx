import React, { useRef, useEffect, useState } from 'react';
import { Canvas, useThree } from '@react-three/fiber';
import * as THREE from 'three';

// The top layer drifts this far per second: what 0.00006 a frame used to
// come to on a 120Hz screen (the look it was tuned on).
const DRIFT_PER_SECOND = 0.0072;
// The drift is far too slow to need a redraw every display frame (60-120 a
// second); 30 keep it looking the same, and cut the GPU work of a
// full-screen canvas that never stops (Firefox's scrolling got stuttery
// under it).
const FRAMES_PER_SECOND = 30;

// Redraws on a timer instead of every display frame (the Canvas runs with
// frameloop="demand"), moving the texture by the time that has passed.
function useSlowDrift(texture) {
  const invalidate = useThree((three) => three.invalidate);

  useEffect(() => {
    if (!texture) {
      return undefined;
    }
    let lastTime = performance.now();
    const drift = () => {
      const now = performance.now();
      texture.offset.y += DRIFT_PER_SECOND * ((now - lastTime) / 1000);
      lastTime = now;
      invalidate();
    };
    const timer = setInterval(drift, 1000 / FRAMES_PER_SECOND);
    return () => clearInterval(timer);
  }, [texture, invalidate]);
}

const MoirePattern = ({ bottomTexturePath, topTexturePath, onLoadComplete }) => {
  const bottomMeshRef = useRef();
  const topMeshRef = useRef();
  const [texture, setTexture] = useState();

  useEffect(() => {
    const textureLoader = new THREE.TextureLoader();

    textureLoader.load(bottomTexturePath, (bottomTexture) => {
      if (bottomMeshRef.current) {
        bottomMeshRef.current.material = new THREE.MeshBasicMaterial({
          map: bottomTexture,
          color: new THREE.Color('white').multiplyScalar(20),
        });
      }

      textureLoader.load(topTexturePath, (topTexture) => {
        topTexture.wrapS = THREE.RepeatWrapping;
        topTexture.wrapT = THREE.RepeatWrapping;
        setTexture(topTexture);

        if (topMeshRef.current) {
          topMeshRef.current.material = new THREE.MeshBasicMaterial({
            map: topTexture,
            transparent: true,
            color: new THREE.Color('white').multiplyScalar(20),
          });
        }

        // Notify that textures have been loaded
        if (onLoadComplete) {
          onLoadComplete();
        }
      });
    });
  }, [bottomTexturePath, topTexturePath, onLoadComplete]);

  useSlowDrift(texture);

  return (
    <>
      <mesh ref={bottomMeshRef} position={[0, 0, 0]}>
        <planeGeometry args={[15, 10]} />
      </mesh>
      <mesh ref={topMeshRef} position={[0, 0, 0]}>
        <planeGeometry args={[15, 10]} />
      </mesh>
    </>
  );
};

const Moire = ({ texture1 = '/tex1_med.png', texture2 = '/tex2_low.png' }) => {
  const [loading, setLoading] = useState(true);
  const [canRunEffect, setCanRunEffect] = useState(true); 
  const coverDivRef = useRef();
  const canvasDivRef = useRef();

  useEffect(() => {
    const canRunIntensiveEffect = () => {
      const canvas = document.createElement('canvas');
      const gl = canvas.getContext('webgl') || canvas.getContext('experimental-webgl');

      if (!gl) {
        return false;
      }

      const maxTextureSize = gl.getParameter(gl.MAX_TEXTURE_SIZE);
      const maxVertexTextures = gl.getParameter(gl.MAX_VERTEX_TEXTURE_IMAGE_UNITS);
      
      return maxTextureSize >= 8192 && maxVertexTextures >= 16;
    };

    const isCapable = canRunIntensiveEffect();
    setCanRunEffect(isCapable);

    if (!isCapable) {
      if (canvasDivRef.current) {
        canvasDivRef.current.style.display = 'none';
      }
      setLoading(false); // no Canvas will mount, so release the cover overlay
    }
  }, []); 


  const handleLoadComplete = () => {
    setLoading(false);
  };

  useEffect(() => {
    if (!loading && coverDivRef.current) {
      coverDivRef.current.style.display = 'none';
    }
  }, [loading]);

  return (
    <div ref={canvasDivRef} id="canvasDiv">
      <div ref={coverDivRef} className="cover-div" style={{ display: loading ? 'block' : 'none' }}></div>
      {canRunEffect && (
        <Canvas frameloop="demand">
          <MoirePattern bottomTexturePath={texture1} topTexturePath={texture2} onLoadComplete={handleLoadComplete} />
        </Canvas>
      )}
    </div>
  );
};

export default Moire;
