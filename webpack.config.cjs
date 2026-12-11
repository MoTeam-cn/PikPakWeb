const path = require('node:path');
const { VueLoaderPlugin } = require('vue-loader');
const HtmlWebpackPlugin = require('html-webpack-plugin');
const MiniCssExtractPlugin = require('mini-css-extract-plugin');
const CssMinimizerPlugin = require('css-minimizer-webpack-plugin');
const TerserPlugin = require('terser-webpack-plugin');
const ForkTsCheckerWebpackPlugin = require('fork-ts-checker-webpack-plugin');
const CopyWebpackPlugin = require('copy-webpack-plugin');

const isDev = process.env.NODE_ENV !== 'production';

/** 前端构建：Vite -> Webpack。dev 下 /api/* 仍直连 edge-core。 */
module.exports = {
  mode: isDev ? 'development' : 'production',
  entry: { app: './src/main.ts' },
  output: {
    path: path.resolve(__dirname, 'dist'),
    filename: isDev ? 'js/[name].js' : 'js/[name].[contenthash:8].js',
    assetModuleFilename: 'assets/[name].[hash:8][ext]',
    clean: true,
  },
  resolve: {
    extensions: ['.ts', '.mjs', '.js', '.vue', '.scss'],
    alias: { '@': path.resolve(__dirname, 'src') },
  },
  module: {
    rules: [
      { test: /\.vue$/, loader: 'vue-loader' },
      {
        test: /\.ts$/,
        loader: 'ts-loader',
        options: { appendTsSuffixTo: [/\.vue$/], transpileOnly: true },
        exclude: /node_modules/,
      },
      {
        test: /\.scss$/,
        use: [isDev ? 'vue-style-loader' : MiniCssExtractPlugin.loader, 'css-loader', 'sass-loader'],
      },
      { test: /\.css$/, use: [isDev ? 'vue-style-loader' : MiniCssExtractPlugin.loader, 'css-loader'] },
      { test: /\.(png|jpe?g|gif|svg|woff2?|eot|ttf)$/, type: 'asset/resource' },
    ],
  },
  plugins: [
    new VueLoaderPlugin(),
    new HtmlWebpackPlugin({ template: 'index.html', title: 'PikPak Edge' }),
    ...(isDev ? [] : [new MiniCssExtractPlugin({ filename: 'css/[name].[contenthash:8].css' })]),
    // 类型检查独立用 vue-tsc 跑（webpack 内嵌会 spawn 子进程，在受限环境不可用）
    new (require('webpack').DefinePlugin)({
      __VUE_OPTIONS_API__: 'true',
      __VUE_PROD_DEVTOOLS__: 'false',
      __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: 'false',
      __ROUTER_MODE_HASH__: JSON.stringify(process.env.ROUTER_MODE === 'hash'),
    }),
    new CopyWebpackPlugin({ patterns: [{ from: 'public', to: '.' }] }),
  ],
  optimization: {
    minimize: !isDev,
    minimizer: ['...', new TerserPlugin({ parallel: false }), new CssMinimizerPlugin({ parallel: false })],
    runtimeChunk: 'single',
    splitChunks: {
      chunks: 'all',
      cacheGroups: {
        // pdfjs / hls / docx-preview / xlsx / jszip 只在点开预览时才动态加载，别被 vendor 合进首屏包
        vendor: {
          test: (module) =>
            /[\\/]node_modules[\\/]/.test(module.resource || '') &&
            !/[\\/]node_modules[\\/](pdfjs-dist|hls\.js|docx-preview|xlsx|jszip)[\\/]/.test(module.resource || ''),
          name: 'vendor',
          priority: -10,
        },
        naiveui: { test: /[\\/]node_modules[\\/]naive-ui[\\/]/, name: 'naive-ui', priority: 0 },
      },
    },
  },
  devServer: {
    port: 5180,
    hot: true,
    historyApiFallback: true,
    // 预览组件的本地测试素材（视频 / PDF / 图片 / 音频 / 文本），只服务 dev，不进构建产物
    static: [
      { directory: path.resolve(__dirname, 'public') },
      { directory: path.resolve(__dirname, 'scripts/demo'), publicPath: '/demo' },
    ],
    setupMiddlewares(middlewares, devServer) {
      devServer.app?.all?.(/\/api\/.*/, async (req, res) => {
        try {
          const { handlePikPakRequest } = await import('./edge-core/pikpak-core.js');
          const chunks = [];
          for await (const chunk of req) chunks.push(chunk);
          const method = (req.method || 'GET').toUpperCase();
          const headers = new Headers();
          for (const [key, value] of Object.entries(req.headers)) {
            if (typeof value === 'string') headers.set(key, value);
          }
          const init = { method, headers };
          if (method !== 'GET' && method !== 'HEAD' && chunks.length) init.body = Buffer.concat(chunks);
          const host = req.headers['x-forwarded-host'] || req.headers.host || '127.0.0.1:5180';
          const proto = req.headers['x-forwarded-proto'] || 'http';
          const request = new Request(new URL(req.originalUrl || req.url, proto + '://' + host), init);
          const env = { ...process.env };
          // 本地 UI 调试：PIKPAK_MOCK=1 用假上游，无账号也能完整预览/调试前端
          if (process.env.PIKPAK_MOCK === '1') {
            const { createMockFetch } = await import('./scripts/mock-fetch.mjs');
            env.PIKPAK_FETCH = createMockFetch();
          }
          if (process.env.PIKPAK_PROXY) {
            const { createProxyFetch } = await import('./edge-node/proxy-fetch.js');
            const proxyFetch = await createProxyFetch(process.env.PIKPAK_PROXY);
            if (proxyFetch) env.PIKPAK_FETCH = proxyFetch;
          }
          const response = await handlePikPakRequest(request, env);
          res.statusCode = response.status;
          response.headers.forEach((value, key) => res.setHeader(key, value));
          res.end(Buffer.from(await response.arrayBuffer()));
        } catch (err) {
          res.statusCode = 500;
          res.setHeader('content-type', 'application/json;charset=UTF-8');
          res.end(JSON.stringify({ ok: false, error: { code: 'E_DEV', message: String(err) } }));
        }
      });
      return middlewares;
    },
  },
  devtool: isDev ? 'eval-source-map' : false,
};
