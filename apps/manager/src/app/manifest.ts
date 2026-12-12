import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "GetMed Manager",
    short_name: "GetMed Dispatch",
    description: "Assign drivers and enter orders for GetMed pharmacies.",
    start_url: "/",
    display: "standalone",
    background_color: "#f7f8f8",
    theme_color: "#0f7a73",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
