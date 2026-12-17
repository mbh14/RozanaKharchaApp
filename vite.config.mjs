import {defineConfig} from 'vite';
export default defineConfig({base:'./',resolve:{alias:{'react-native':'react-native-web'}},define:{'process.env.NODE_ENV':JSON.stringify('production'),'__DEV__':false},build:{target:'es2022'}});
