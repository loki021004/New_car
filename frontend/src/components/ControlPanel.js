import React, {useState} from "react";

const API = "http://localhost:5000/api"; // change if backend hosted elsewhere

export default function ControlPanel(){
  const [status, setStatus] = useState("idle");
  const send = async (dir) => {
    setStatus("sending");
    try {
      const r = await fetch(`${API}/move/${dir}`);
      const j = await r.json();
      if (r.ok) setStatus(`ok: ${dir}`);
      else setStatus(`err: ${j.message || JSON.stringify(j)}`);
    } catch (e) {
      setStatus("network error");
    }
  };

  const btn = (label, dir) => (
    <button onClick={() => send(dir)} style={{margin:8,padding:"12px 18px",fontSize:16}}>{label}</button>
  );

  return (
    <div style={{display:"inline-block", border:"1px solid #ddd", padding:20, borderRadius:8}}>
      <div>{btn("Forward","forward")}</div>
      <div style={{marginTop:10}}>
        {btn("Left","left")}
        {btn("Stop","stop")}
        {btn("Right","right")}
      </div>
      <div style={{marginTop:10}}>{btn("Backward","backward")}</div>
      <div style={{marginTop:12}}>Status: <strong>{status}</strong></div>
    </div>
  );
}
