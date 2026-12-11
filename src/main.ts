import { createApp } from 'vue';
import { createPinia } from 'pinia';
import App from './App.vue';
import router from './router';

// 样式集中在 styles/（SCSS），入口只引入主样式
import './styles/main.scss';

const app = createApp(App);
app.use(createPinia());
app.use(router);
app.mount('#app');
