import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
export default defineConfig({plugins:[react(),VitePWA({registerType:'autoUpdate',includeAssets:['casur.png','icon.svg','icon-192.png','icon-512.png'],manifest:{name:'Planillas Digitales Productores CASUR',short_name:'Planillas Productores',description:'Registro local de labores',start_url:'./',display:'standalone',background_color:'#f3f6f4',theme_color:'#126b3d',icons:[{src:'icon-192.png',sizes:'192x192',type:'image/png',purpose:'any'},{src:'icon-512.png',sizes:'512x512',type:'image/png',purpose:'any'}]}})]});
