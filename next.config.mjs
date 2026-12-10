/** @type {import('next').NextConfig} */
const nextConfig = {
  serverExternalPackages: ['ffmpeg-static'],
  compiler: {
    removeConsole: {
      exclude: ['error'],
    },
  },
  outputFileTracingIncludes: {
    '/api/transcode/*': ['node_modules/ffmpeg-static/ffmpeg*'],
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
