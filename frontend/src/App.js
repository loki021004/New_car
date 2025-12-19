import React from "react";
import ControlPanel from "./components/ControlPanel";

function App(){
  return (
    <div style={{fontFamily:"Arial", textAlign:"center", padding:20}}>
      <h2>ESP32 Car Control</h2>
      <ControlPanel />
    </div>
  );
}

export default App;
