"use client";
import { Canvas } from "@react-three/fiber";
import { OrbitControls } from "@react-three/drei";
import { useState } from "react";
import Scholar from "./Scholar";
import { COAT_COLORS, HAIR_COLORS, HAIR_STYLES, PROPS, avatarSpec, type Avatar } from "@/lib/avatar";

export default function AvatarPicker({
  initial,
  name,
  onSave,
  onClose,
}: {
  initial: Avatar;
  name: string;
  onSave: (a: Avatar) => void;
  onClose: () => void;
}) {
  const [a, setA] = useState<Avatar>(initial);
  const set = (patch: Partial<Avatar>) => setA((x) => ({ ...x, ...patch }));
  return (
    <div className="modal-back" role="dialog" aria-modal="true" aria-label="選擇你的角色">
      <div className="modal card">
        <button className="close" aria-label="關閉" onClick={onClose}>×</button>
        <h2 style={{ fontSize: 26 }}>選擇你的角色</h2>
        <p className="mute" style={{ margin: "4px 0 12px" }}>這個角色會代表你在群島上走來走去，同學也看得到。</p>
        <div className="picker">
          <div className="preview">
            <Canvas camera={{ position: [0, 1.1, 3], fov: 35 }} dpr={[1, 2]}>
              <hemisphereLight args={["#ffffff", "#e8cfa0", 1.2]} />
              <directionalLight position={[3, 5, 4]} intensity={1.4} />
              <group position={[-0.15, -0.35, 0]} scale={1.5}>
                <Scholar spec={avatarSpec(a, name)} coat={a.coat} still={false} phase={0} />
              </group>
              <OrbitControls enablePan={false} enableZoom={false} target={[0, 0.55, 0]} />
            </Canvas>
            <span className="name-tag" style={{ position: "absolute", left: "50%", bottom: 10, transform: "translateX(-50%)" }}>{name}</span>
          </div>
          <div className="opts-grid">
            <fieldset>
              <legend>髮型</legend>
              <div className="row">
                {HAIR_STYLES.map((h) => (
                  <button key={h.id} className="pill small-pill" aria-pressed={a.style === h.id} onClick={() => set({ style: h.id })}>{h.label}</button>
                ))}
              </div>
            </fieldset>
            <fieldset>
              <legend>髮色</legend>
              <div className="row">
                {HAIR_COLORS.map((c) => (
                  <button key={c} className="swatch" aria-label={`髮色 ${c}`} aria-pressed={a.hair === c} style={{ background: c }} onClick={() => set({ hair: c })} />
                ))}
              </div>
            </fieldset>
            <fieldset>
              <legend>背心顏色</legend>
              <div className="row">
                {COAT_COLORS.map((c) => (
                  <button key={c} className="swatch" aria-label={`背心 ${c}`} aria-pressed={a.coat === c} style={{ background: c }} onClick={() => set({ coat: c })} />
                ))}
              </div>
            </fieldset>
            <fieldset>
              <legend>配件</legend>
              <div className="row">
                <button className="pill small-pill" aria-pressed={a.glasses} onClick={() => set({ glasses: !a.glasses })}>眼鏡</button>
                <button className="pill small-pill" aria-pressed={a.beard} onClick={() => set({ beard: !a.beard })}>鬍子</button>
              </div>
            </fieldset>
            <fieldset>
              <legend>手上拿</legend>
              <div className="row">
                {PROPS.map((p) => (
                  <button key={p.id} className="pill small-pill" aria-pressed={a.prop === p.id} onClick={() => set({ prop: p.id })}>{p.label}</button>
                ))}
              </div>
            </fieldset>
          </div>
        </div>
        <div className="row" style={{ marginTop: 16, justifyContent: "flex-end" }}>
          <button className="btn ghost" onClick={onClose}>取消</button>
          <button className="btn" onClick={() => onSave(a)}>就是這個，去散步！</button>
        </div>
      </div>
    </div>
  );
}
