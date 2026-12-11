<script lang="ts">
  import Header from "$lib/Header.svelte";
  import Footer from "$lib/Footer.svelte";
  import { timeAgo } from "$lib/utils";
  import "../app.css";
  // 2 KB, inlined so the favicon costs no extra request (static/favicon.ico still exists for direct hits)
  import favicon from "$lib/images/favicon.png?inline";
  interface Props {
    children?: import("svelte").Snippet;
  }

  let { children }: Props = $props();

  // Pages are prerendered and ship no framework JS, so relative dates ("2 years ago")
  // and the copyright year would freeze at build time. This tiny inline script
  // recomputes them for the visitor, reusing the same timeAgo() as the server render.
  const refreshDates = `<script>(()=>{const timeAgo=${timeAgo.toString()};for(const e of document.querySelectorAll("[data-time-ago]"))e.textContent=timeAgo(e.dataset.timeAgo);for(const e of document.querySelectorAll("[data-year]"))e.textContent=new Date().getFullYear()})()<\/script>`;
</script>

<svelte:head>
  <link rel="icon" type="image/png" href={favicon} />
</svelte:head>

<Header />

<main class="layout-md pt-8">
  {@render children?.()}
</main>

<Footer />

{@html refreshDates}
