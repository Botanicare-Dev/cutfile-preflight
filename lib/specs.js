// Cut-file and digital-download rules. Every rule carries a source URL and the date it was
// last checked against that source (America/Los_Angeles). Values only from the cited pages.
export const MB = 1000 * 1000; // Etsy states "20MB"; we use decimal MB and also warn near the limit.

export const TARGETS = {
  cricut_design_space: {
    name: "Cricut Design Space (image upload)",
    acceptsVector: ["svg", "dxf"],
    rules: [
      {
        id: "max_paths",
        limit: 5000,
        rule: "SVGs are restricted to 5000 paths; more than 5000 causes the upload error \"File Too Large. To upload, reduce size, then try again.\"",
        source: "https://help.cricut.com/hc/en-us/articles/360009556313-How-to-upload-images-into-Design-Space",
        verified: "2026-12-07",
      },
      {
        id: "no_live_text",
        rule: "SVG/DXF files cannot contain editable text; convert text to shapes (Create Outlines / Convert to Curves / Object to Path) before export.",
        source: "https://help.cricut.com/hc/en-us/articles/360009553213-Image-uploads-unsupported-items",
        verified: "2026-12-07",
      },
      {
        id: "no_clipping_paths",
        rule: "SVG/DXF files cannot contain clipping paths; flatten them into single shapes (e.g. Pathfinder in Illustrator).",
        source: "https://help.cricut.com/hc/en-us/articles/360009553213-Image-uploads-unsupported-items",
        verified: "2026-12-07",
      },
      {
        id: "no_pattern_fills",
        rule: "SVG/DXF files cannot contain pattern fills (anything other than flat colours: gradients, textures, patterns, images).",
        source: "https://help.cricut.com/hc/en-us/articles/360009553213-Image-uploads-unsupported-items",
        verified: "2026-12-07",
      },
      {
        id: "no_linked_images",
        rule: "SVG/DXF files cannot contain linked images (images stored outside the file).",
        source: "https://help.cricut.com/hc/en-us/articles/360009553213-Image-uploads-unsupported-items",
        verified: "2026-12-07",
      },
      {
        id: "no_embedded_raster",
        rule: "SVG/DXF files cannot contain non-vector (raster) images, photographs or gradients. Use JPG/PNG with Print Then Cut instead.",
        source: "https://help.cricut.com/hc/en-us/articles/360009553213-Image-uploads-unsupported-items",
        verified: "2026-12-07",
      },
    ],
  },
  silhouette_studio: {
    name: "Silhouette Studio",
    rules: [
      {
        id: "svg_needs_designer_edition",
        rule: "The free Basic Edition opens DXF, STUDIO/STUDIO3, GSD/GST and Silhouette Design Store files, but not SVG. SVG and PDF need Designer Edition (paid upgrade) or higher.",
        source: "https://silhouetteamerica.freshdesk.com/support/solutions/articles/35000282776-file-types-and-features",
        verified: "2026-12-07",
      },
    ],
  },
  etsy_digital: {
    name: "Etsy digital listing (instant download)",
    maxFiles: 5,
    maxFileBytes: 20 * MB,
    allowedExtensions: ["bmp", "doc", "gif", "jpeg", "jpg", "mobi", "mov", "mp3", "mpeg", "pdf", "png", "psp", "rtf", "stl", "txt", "zip", "epub", "ibook"],
    maxNameLength: 70,
    rules: [
      {
        id: "max_files",
        limit: 5,
        rule: "You can upload up to five digital files per listing.",
        source: "https://help.etsy.com/hc/en-us/articles/115015628347-How-to-Manage-Your-Digital-Listings",
        verified: "2026-12-07",
      },
      {
        id: "max_file_size",
        limit: "20MB",
        rule: "The maximum size for each file is 20MB.",
        source: "https://help.etsy.com/hc/en-us/articles/115015628347-How-to-Manage-Your-Digital-Listings",
        verified: "2026-12-07",
      },
      {
        id: "allowed_types",
        rule: "Supported file types: .bmp .doc .gif .jpeg .jpg .mobi .mov .mp3 .mpeg .pdf .png .psp .rtf .stl .txt .zip .ePUB .iBook. SVG is not on the list, so cut files go inside a .zip.",
        source: "https://help.etsy.com/hc/en-us/articles/115015628347-How-to-Manage-Your-Digital-Listings",
        verified: "2026-12-07",
      },
      {
        id: "file_names",
        limit: 70,
        rule: "File names are limited to 70 alphanumeric characters, periods, underscores, or hyphens. Buyers see the same names, and names cannot be edited after upload.",
        source: "https://help.etsy.com/hc/en-us/articles/115015628347-How-to-Manage-Your-Digital-Listings",
        verified: "2026-12-07",
      },
    ],
  },
};

export const TARGET_IDS = Object.keys(TARGETS);

export function getSpecs(target) {
  if (!target) return { targets: TARGET_IDS.map((id) => ({ id, name: TARGETS[id].name, rules: TARGETS[id].rules.length })) };
  const t = TARGETS[target];
  if (!t) throw new Error(`Unknown target "${target}". Use one of: ${TARGET_IDS.join(", ")}`);
  return { id: target, ...t };
}

export function ruleRef(target, id) {
  const r = TARGETS[target].rules.find((x) => x.id === id);
  return { source: r.source, verified: r.verified };
}
