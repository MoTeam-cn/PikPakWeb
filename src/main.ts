import { createApp } from 'vue';
import { createPinia } from 'pinia';
import App from './App.vue';
import router from './router';

// 样式集中在 styles/（SCSS），入口只引入主样式
import './styles/main.scss';
// Noto Sans SC 分片字体：中文按 unicode-range 只加载用到的子集
import './assets/fonts/noto-sc.css';

const app = createApp(App);
app.use(createPinia());
app.use(router);
app.mount('#app');
