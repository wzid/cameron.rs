<script lang="ts">
  // Renders an icon into the prerendered HTML (no runtime fetch, no client JS).
  // To use a new icon, add its name to scripts/build-icons.mjs and re-run it.
  import { icons } from "$lib/icons";

  let { icon, width = 18, height = 18, class: klass = "" }: { icon: string; width?: number | string; height?: number | string; class?: string } = $props();
  const data = icons[icon];
  if (!data) throw new Error(`Icon "${icon}" is missing: add it to scripts/build-icons.mjs`);
</script>

<svg xmlns="http://www.w3.org/2000/svg" {width} {height} viewBox={data.viewBox} class={klass} aria-hidden="true">{@html data.body}</svg>
