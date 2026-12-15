/** Official showcase media viewed on Higgsfield's dashboard and model playgrounds.
 * These examples are UI references, never campaign assets or generation receipts.
 * Posters ship with the app; full video previews load only when opened.
 */
export interface StudioExample {
  id: string;
  family: "image" | "video" | "influencer" | "video-edit";
  category: "Product" | "People & product" | "Motion" | "Characters" | "Video styles";
  modelId: string;
  modelLabel: string;
  title: string;
  description: string;
  imageUrl: string;
  videoUrl?: string;
  sourceUrl: string;
  /** Original playground prompts are distinguished from Praxa's suggested directions. */
  prompt?: string;
  promptKind?: "original" | "suggested";
}

export const HIGGSFIELD_EXAMPLES: readonly StudioExample[] = [
  {
    id: "marketing-fragrance",
    family: "image",
    category: "Product",
    modelId: "higgsfield/marketing-studio/image",
    modelLabel: "Marketing Studio Image",
    title: "A product in the spotlight",
    description: "A floating fragrance bottle, white florals and sculptural blue ribbons. Explore product composition, lighting and campaign imagery.",
    imageUrl: "./studio-examples/higgsfield/marketing-studio.webp",
    sourceUrl: "https://open.higgsfield.ai/models/marketing-studio/image/playground",
    prompt: "A clear VEILUME perfume bottle with a black cap floats at an angle among white flowers. Glossy blue loops wrap around the bottle. The background fades from deep blue to white.",
  },
  {
    id: "kling-flower-field",
    family: "video",
    category: "Motion",
    modelId: "higgsfield/kling-video/v3.0/pro/text-to-video",
    modelLabel: "Kling 3.0 Pro",
    title: "Make the impossible move",
    description: "A cinematic flight over a field of pink flowers. Explore camera movement and imaginative action with Kling 3.0.",
    imageUrl: "./studio-examples/higgsfield/kling-3.webp",
    videoUrl: "https://d28lhcrx5qdowv.cloudfront.net/media/explore/media/a8482c00a810bf05f4264db8ac3ad63847b37998d258f931588e963fa8eb4435-video.mp4",
    sourceUrl: "https://open.higgsfield.ai/models/kling-video/v3.0/pro/text-to-video/playground",
    prompt: "A man jumps up from a field of pink flowers, throwing petals into the air. Four people dive forward and fly above the flowers with their arms outstretched. The camera follows them, then rises as they fly away together.",
  },
  {
    id: "influencer-character-sheet",
    family: "influencer",
    category: "Characters",
    modelId: "higgsfield/higgsfield/ai-influencer",
    modelLabel: "AI Influencer",
    title: "A character with a point of view",
    description: "A stylized character shown in portrait and full-body views. Build a consistent visual reference for your campaign's cast.",
    imageUrl: "./studio-examples/higgsfield/ai-influencer.webp",
    sourceUrl: "https://open.higgsfield.ai/models/higgsfield/ai-influencer/playground",
  },
  {
    id: "genjutsu-style",
    family: "video-edit",
    category: "Video styles",
    modelId: "higgsfield/higgsfield/genjutsu/restyle/v1.0",
    modelLabel: "Genjutsu Restyle",
    title: "Reimagine the scene",
    description: "Higgsfield's Genjutsu showcase. Bring your own source clip and choose a visual preset to explore a different look.",
    imageUrl: "./studio-examples/higgsfield/genjutsu.webp",
    videoUrl: "https://d28lhcrx5qdowv.cloudfront.net/media/explore/media/478325c2a854b75ffc4d59b5704be94f4db14c810039f5d3aa11bcca31c56894-video.mp4",
    sourceUrl: "https://open.higgsfield.ai/models/higgsfield/genjutsu/restyle/v1.0/playground",
  },
  {
    id: "seedance-fantasy-flight",
    family: "video",
    category: "Motion",
    modelId: "higgsfield/bytedance/seedance-2.5/text-to-video",
    modelLabel: "Seedance 2.5",
    title: "Build a world in motion",
    description: "A traveler and a griffin set off through a fantasy landscape. Explore cinematic storytelling with Seedance 2.5.",
    imageUrl: "./studio-examples/higgsfield/seedance-2-5.webp",
    videoUrl: "https://d28lhcrx5qdowv.cloudfront.net/media/explore/media/e49233cbd94028feaafc895fc1350b276278a66ab9672b5a9cf7045c2b2fd239-video.mp4",
    sourceUrl: "https://open.higgsfield.ai/models/bytedance/seedance-2.5/text-to-video/playground",
    prompt: "A traveler takes off on a griffin, flying past floating islands and waterfalls. They skim a river, and the rider touches the water. The camera dives underwater to reveal glowing creatures, then follows the griffin back into the sky.",
  },
  ...([
    {
      id: "ice-cube-hover", title: "Ice Cube Hover", category: "Product",
      description: "A fragrance bottle suspended above cherry-filled ice, against a soft pink backdrop.",
      prompt: "Create a studio campaign image of the referenced product hovering above a translucent ice cube with cherries frozen inside. Use a dusty pink background, soft directional light, crisp condensation and a few cherries at the base. Keep the product shape and label faithful to the reference.",
    },
    {
      id: "brushed-tin", title: "Brushed Tin", category: "People & product",
      description: "An expressive close-up with a small product held beside the face. Warm light and natural texture.",
      prompt: "Create a candid beauty campaign portrait of an adult smiling and holding the referenced product beside their face. Use warm cream tones, soft studio light and natural skin texture. Keep the product clearly visible and faithful to its reference. Use the optional model reference for the person's appearance.",
    },
    {
      id: "chilled-can", title: "Chilled Can", category: "People & product",
      description: "A drink in the summer sun, framed close to a reclining model on a blue towel.",
      prompt: "Create a sunny lifestyle campaign image of an adult reclining on a soft blue towel and holding the referenced beverage close to the camera. Use a low, intimate angle, clear blue sky, sharp summer shadows and a relaxed expression. Preserve the product's packaging and label.",
    },
    {
      id: "emerald-pajamas", title: "Emerald Pajamas", category: "People & product",
      description: "A cozy lifestyle scene with rich emerald fabric, an oversized rust-colored cushion and a product.",
      prompt: "Create a relaxed lifestyle campaign portrait of an adult in emerald pajamas holding a large rust-colored cushion with the referenced product in the foreground. Use a warm neutral backdrop, soft light and tactile fabrics. Preserve the product's packaging and make its label legible.",
    },
    {
      id: "linen-lid-lift", title: "Linen Lid Lift", category: "Product",
      description: "An open skincare jar on printed linen. Sunlight brings out the cream and brushed-metal lid.",
      prompt: "Create a close-up campaign still life of the referenced skincare jar with its lid lifted to reveal the cream. Place it on textured printed linen with small gold accessories nearby. Use directional morning sunlight, realistic cream texture and refined shadows. Preserve the product's branding.",
    },
    {
      id: "golden-dew", title: "Golden Dew", category: "People & product",
      description: "A dewy beauty portrait with a lavender product and a bright yellow backdrop.",
      prompt: "Create a close-up beauty campaign portrait of an adult holding the referenced product gently against their cheek. Use slicked-back hair, dewy skin, a saturated yellow backdrop and clean directional light. Keep the packaging prominent and faithful to the supplied reference.",
    },
    {
      id: "sky-high-chili", title: "Sky High Chili", category: "People & product",
      description: "A bold low-angle portrait, with a jar held toward the lens under open blue sky.",
      prompt: "Create a low-angle outdoor campaign portrait of an adult in a dark teal overshirt holding the referenced product jar toward the lens. Use a wide perspective, open blue sky and crisp daylight. Make the jar the focal point and preserve its shape, label and packaging.",
    },
    {
      id: "blue-sky-cap", title: "Blue Sky Cap", category: "People & product",
      description: "A drink meets streetwear: sunglasses, a green vest and crisp daylight against blue sky.",
      prompt: "Create a streetwear-inspired lifestyle image of an adult wearing sunglasses, a white ribbed top and a dark green vest, holding the referenced beverage near the chest. Use a close crop, bright blue sky and crisp natural light. Preserve the product's packaging and make it the focus.",
    },
  ] as const).map(item => ({
    ...item,
    family: "image" as const,
    modelId: "higgsfield/marketing-studio/image",
    modelLabel: "Marketing Studio Image",
    imageUrl: `./studio-examples/higgsfield/${item.id}.avif`,
    sourceUrl: "https://higgsfield.ai/marketing-studio",
    promptKind: "suggested" as const,
  })),
];
