import type { SeedMakerProfile } from "../seed.js";

/**
 * Phones, links and logos for the seed makers, as Roy approved them on
 * 2026-12-25 (ENG-823). Phones are E.164, parsed with each maker's
 * machinedpens country. A maker whose light and dark logos are the same file
 * has only a light logo, which shows in both themes. Each logo is cached in
 * the dev Bunny zone at its `cacheObjectPath`.
 *
 * @internal
 */
export const makerProfiles: readonly SeedMakerProfile[] = [
  {
    slug: "confounded-machine",
    links: [
      {
        kind: "youtube",
        label: null,
        url: "https://youtube.com/channel/UCcRm7BOOAQgbuehhrHCc34Q",
      },
      {
        kind: "instagram",
        label: null,
        url: "https://instagram.com/confoundedmachine",
      },
    ],
    logo: {
      light: {
        cacheObjectPath:
          "imports/maker-logos/confounded-machine-light-8f1b6d2895b5cf3c57b5ccbdcff75b3b3e81d3188a40871bc680393f9be20f6a.png",
        contentType: "image/png",
        fileName: "confounded-machine-light.png",
        height: 228,
        sha256:
          "8f1b6d2895b5cf3c57b5ccbdcff75b3b3e81d3188a40871bc680393f9be20f6a",
        size: 4299,
        width: 100,
      },
    },
  },
  {
    slug: "q3d",
    links: [
      {
        kind: "facebook",
        label: null,
        url: "https://facebook.com/q3dstore",
      },
      {
        kind: "instagram",
        label: null,
        url: "https://instagram.com/theqtrain23",
      },
    ],
    logo: {
      light: {
        cacheObjectPath:
          "imports/maker-logos/q3d-light-4f6fef1a23cee290eae283cb5c963d999ec5c61bb2f73eb3b079fba4393acd16.png",
        contentType: "image/png",
        fileName: "q3d-light.png",
        height: 1024,
        sha256:
          "4f6fef1a23cee290eae283cb5c963d999ec5c61bb2f73eb3b079fba4393acd16",
        size: 208939,
        width: 993,
      },
    },
  },
  {
    slug: "focusworks",
    phone: "+16048650398",
    links: [
      {
        kind: "facebook",
        label: null,
        url: "https://facebook.com/groups/focusworks",
      },
      {
        kind: "instagram",
        label: null,
        url: "https://instagram.com/focusworksedc",
      },
      {
        kind: "youtube",
        label: null,
        url: "https://youtube.com/c/JordyWallacefocusworks",
      },
      {
        kind: "tiktok",
        label: null,
        url: "https://tiktok.com/@focusworksedc",
      },
      {
        kind: "pinterest",
        label: null,
        url: "https://ca.pinterest.com/focusworks_edc",
      },
      {
        kind: "linkedin",
        label: null,
        url: "https://linkedin.com/company/focusworks-edc",
      },
    ],
    logo: {
      dark: {
        cacheObjectPath:
          "imports/maker-logos/focusworks-dark-959ba77b9b6a7ae0e502c1fc26d9b87c1575b79932b2751ae17af3db9b8198fd.png",
        contentType: "image/png",
        fileName: "focusworks-dark.png",
        height: 148,
        sha256:
          "959ba77b9b6a7ae0e502c1fc26d9b87c1575b79932b2751ae17af3db9b8198fd",
        size: 8880,
        width: 546,
      },
      light: {
        cacheObjectPath:
          "imports/maker-logos/focusworks-light-68d9d7654edc09334f1fdbad2a16123fef987f998a94e5a86569ce56739c786f.png",
        contentType: "image/png",
        fileName: "focusworks-light.png",
        height: 148,
        sha256:
          "68d9d7654edc09334f1fdbad2a16123fef987f998a94e5a86569ce56739c786f",
        size: 9411,
        width: 546,
      },
    },
  },
  {
    slug: "seguin",
    links: [
      {
        kind: "facebook",
        label: null,
        url: "https://facebook.com/andrew.seguin.2025",
      },
      {
        kind: "instagram",
        label: null,
        url: "https://instagram.com/seguinink",
      },
    ],
    logo: {
      dark: {
        cacheObjectPath:
          "imports/maker-logos/seguin-dark-33dad900f29c66033b2a6a9a6341971078a9f9c3220a44dcd47534a9b45cd06b.png",
        contentType: "image/png",
        fileName: "seguin-dark.png",
        height: 737,
        sha256:
          "33dad900f29c66033b2a6a9a6341971078a9f9c3220a44dcd47534a9b45cd06b",
        size: 21963,
        width: 715,
      },
      light: {
        cacheObjectPath:
          "imports/maker-logos/seguin-light-aab5d80a1823ee503d4a3e6a946ec293421a8fe08a00170af00db7a2ac19e81a.png",
        contentType: "image/png",
        fileName: "seguin-light.png",
        height: 737,
        sha256:
          "aab5d80a1823ee503d4a3e6a946ec293421a8fe08a00170af00db7a2ac19e81a",
        size: 20376,
        width: 715,
      },
    },
  },
  {
    slug: "grimsmo",
    links: [
      {
        kind: "instagram",
        label: null,
        url: "https://instagram.com/grimsmo.official",
      },
      {
        kind: "youtube",
        label: null,
        url: "https://youtube.com/@JohnGrimsmo",
      },
    ],
    logo: {
      dark: {
        cacheObjectPath:
          "imports/maker-logos/grimsmo-dark-47577a2550d4da1f6aaee3c151751b1eabad2b688c0b97642694a153d8a53942.png",
        contentType: "image/png",
        fileName: "grimsmo-dark.png",
        height: 334,
        sha256:
          "47577a2550d4da1f6aaee3c151751b1eabad2b688c0b97642694a153d8a53942",
        size: 17425,
        width: 862,
      },
      light: {
        cacheObjectPath:
          "imports/maker-logos/grimsmo-light-67b787a2c314094e5ff38c188abe8da7d3c9738e3d1721351143bc0836d27296.png",
        contentType: "image/png",
        fileName: "grimsmo-light.png",
        height: 334,
        sha256:
          "67b787a2c314094e5ff38c188abe8da7d3c9738e3d1721351143bc0836d27296",
        size: 18569,
        width: 862,
      },
    },
  },
  {
    slug: "spp",
    links: [],
    logo: {
      light: {
        cacheObjectPath:
          "imports/maker-logos/spp-light-3541a70e0ed4d31f886436010aa8ce3078b98641d7fb91cde7cedacf2c8d1bd6.png",
        contentType: "image/png",
        fileName: "spp-light.png",
        height: 240,
        sha256:
          "3541a70e0ed4d31f886436010aa8ce3078b98641d7fb91cde7cedacf2c8d1bd6",
        size: 38910,
        width: 1024,
      },
    },
  },
  {
    slug: "machinewise",
    links: [
      {
        kind: "instagram",
        label: null,
        url: "https://instagram.com/machinewise",
      },
      {
        kind: "youtube",
        label: null,
        url: "https://youtube.com/@MachineWise",
      },
    ],
    logo: {
      light: {
        cacheObjectPath:
          "imports/maker-logos/machinewise-light-ddb0b6d267f6d9a77e6d0893753f1f561321434e8f6a972dfd117e94ec899a55.png",
        contentType: "image/png",
        fileName: "machinewise-light.png",
        height: 1022,
        sha256:
          "ddb0b6d267f6d9a77e6d0893753f1f561321434e8f6a972dfd117e94ec899a55",
        size: 39833,
        width: 884,
      },
    },
  },
  {
    slug: "schon-dsgn",
    links: [
      {
        kind: "facebook",
        label: null,
        url: "https://facebook.com/SchonDSGN",
      },
      {
        kind: "x",
        label: null,
        url: "https://twitter.com/schon_dsgn",
      },
      {
        kind: "instagram",
        label: null,
        url: "https://instagram.com/schon_dsgn",
      },
      {
        kind: "youtube",
        label: null,
        url: "https://youtube.com/@schon_dsgn",
      },
      {
        kind: "tiktok",
        label: null,
        url: "https://tiktok.com/@schon_dsgn",
      },
    ],
    logo: {
      light: {
        cacheObjectPath:
          "imports/maker-logos/schon-dsgn-light-a0a83ed398d145c38290116d8ce1dff0109f8fa0438c0758c0c76becfb3c846e.png",
        contentType: "image/png",
        fileName: "schon-dsgn-light.png",
        height: 159,
        sha256:
          "a0a83ed398d145c38290116d8ce1dff0109f8fa0438c0758c0c76becfb3c846e",
        size: 15888,
        width: 384,
      },
    },
  },
  {
    slug: "the-right-choice-painting-company",
    links: [
      {
        kind: "instagram",
        label: null,
        url: "https://instagram.com/therightchoicepaintingcompany",
      },
    ],
  },
  {
    slug: "modern-fuel",
    links: [
      {
        kind: "instagram",
        label: null,
        url: "https://instagram.com/modern_fuel/reels",
      },
      {
        kind: "x",
        label: null,
        url: "https://twitter.com/modernfuel",
      },
      {
        kind: "instagram",
        label: null,
        url: "https://instagram.com/modern_fuel",
      },
    ],
    logo: {
      dark: {
        cacheObjectPath:
          "imports/maker-logos/modern-fuel-dark-7b3cdaba75ac2870b0e229524d9df2dc53f2dfb901d9da6684f8c831fed8aaec.png",
        contentType: "image/png",
        fileName: "modern-fuel-dark.png",
        height: 32,
        sha256:
          "7b3cdaba75ac2870b0e229524d9df2dc53f2dfb901d9da6684f8c831fed8aaec",
        size: 1023,
        width: 32,
      },
      light: {
        cacheObjectPath:
          "imports/maker-logos/modern-fuel-light-8b13cc3e0548726bb7718a0995b49d7e8b829c424556900d048566e0896a1fd3.png",
        contentType: "image/png",
        fileName: "modern-fuel-light.png",
        height: 32,
        sha256:
          "8b13cc3e0548726bb7718a0995b49d7e8b829c424556900d048566e0896a1fd3",
        size: 1025,
        width: 32,
      },
    },
  },
  {
    slug: "tactile-turn",
    links: [
      {
        kind: "instagram",
        label: null,
        url: "https://instagram.com/tactileturn",
      },
      {
        kind: "facebook",
        label: null,
        url: "https://facebook.com/tactileturn",
      },
    ],
    logo: {
      dark: {
        cacheObjectPath:
          "imports/maker-logos/tactile-turn-dark-9afa710c400e372854c8921f802c4cd77aa3a1bbdf00f387eb5404d04b8208a9.png",
        contentType: "image/png",
        fileName: "tactile-turn-dark.png",
        height: 164,
        sha256:
          "9afa710c400e372854c8921f802c4cd77aa3a1bbdf00f387eb5404d04b8208a9",
        size: 6662,
        width: 894,
      },
      light: {
        cacheObjectPath:
          "imports/maker-logos/tactile-turn-light-aa2f32e032d3c9f8ed25ff307a09d90fcdb75ec2f72f548bb6ed1027466dc55f.png",
        contentType: "image/png",
        fileName: "tactile-turn-light.png",
        height: 149,
        sha256:
          "aa2f32e032d3c9f8ed25ff307a09d90fcdb75ec2f72f548bb6ed1027466dc55f",
        size: 8042,
        width: 802,
      },
    },
  },
  {
    slug: "inventery",
    links: [
      {
        kind: "instagram",
        label: null,
        url: "https://instagram.com/inventery.co",
      },
      {
        kind: "x",
        label: null,
        url: "https://x.com/inventeryco",
      },
      {
        kind: "discord",
        label: null,
        url: "https://discord.gg/VcfYrsmRn",
      },
      {
        kind: "facebook",
        label: null,
        url: "https://facebook.com/inventery.co",
      },
      {
        kind: "pinterest",
        label: null,
        url: "https://pinterest.com/Inventery",
      },
    ],
    logo: {
      dark: {
        cacheObjectPath:
          "imports/maker-logos/inventery-dark-e0e3f16b32c71f7de7daf45d9326093421665221d09f859a5be16835f33bab54.png",
        contentType: "image/png",
        fileName: "inventery-dark.png",
        height: 28,
        sha256:
          "e0e3f16b32c71f7de7daf45d9326093421665221d09f859a5be16835f33bab54",
        size: 467,
        width: 28,
      },
      light: {
        cacheObjectPath:
          "imports/maker-logos/inventery-light-08e714522e4582d1389b9272ec5d666aec4372ed6533959aa5e49793da885685.png",
        contentType: "image/png",
        fileName: "inventery-light.png",
        height: 28,
        sha256:
          "08e714522e4582d1389b9272ec5d666aec4372ed6533959aa5e49793da885685",
        size: 740,
        width: 28,
      },
    },
  },
  {
    slug: "matthew-martin",
    links: [],
    logo: {
      dark: {
        cacheObjectPath:
          "imports/maker-logos/matthew-martin-dark-445f8d6339ddbc9f45eed9761eee02d283ed4b3ccf5194d26dbe7947a0f01aa5.png",
        contentType: "image/png",
        fileName: "matthew-martin-dark.png",
        height: 944,
        sha256:
          "445f8d6339ddbc9f45eed9761eee02d283ed4b3ccf5194d26dbe7947a0f01aa5",
        size: 78494,
        width: 941,
      },
      light: {
        cacheObjectPath:
          "imports/maker-logos/matthew-martin-light-620cc92cb06415c777991626c25f54654201b68ab76d86ed3e30d083939545e4.png",
        contentType: "image/png",
        fileName: "matthew-martin-light.png",
        height: 944,
        sha256:
          "620cc92cb06415c777991626c25f54654201b68ab76d86ed3e30d083939545e4",
        size: 74881,
        width: 941,
      },
    },
  },
  {
    slug: "og-brad",
    links: [
      {
        kind: "instagram",
        label: null,
        url: "https://instagram.com/og_bradtv",
      },
      {
        kind: "youtube",
        label: null,
        url: "https://youtube.com/@OGBRADSHOP",
      },
      {
        kind: "patreon",
        label: null,
        url: "https://patreon.com/cw/OG_BRADTV",
      },
    ],
    logo: {
      dark: {
        cacheObjectPath:
          "imports/maker-logos/og-brad-dark-225cf9239467a33a7418f07b8424c608193e18319a982f32f47dd69d3e61775c.png",
        contentType: "image/png",
        fileName: "og-brad-dark.png",
        height: 511,
        sha256:
          "225cf9239467a33a7418f07b8424c608193e18319a982f32f47dd69d3e61775c",
        size: 55147,
        width: 1008,
      },
      light: {
        cacheObjectPath:
          "imports/maker-logos/og-brad-light-aa0e25ee3df540307f78b1cd87789cdaaa0d86dbdc5ec6936a9289dba79a18ef.png",
        contentType: "image/png",
        fileName: "og-brad-light.png",
        height: 511,
        sha256:
          "aa0e25ee3df540307f78b1cd87789cdaaa0d86dbdc5ec6936a9289dba79a18ef",
        size: 59679,
        width: 1008,
      },
    },
  },
  {
    slug: "billetspin",
    links: [
      {
        kind: "youtube",
        label: null,
        url: "https://youtube.com/channel/UCxZbMn2n7KTg83BvXoa-Olw/videos",
      },
      {
        kind: "facebook",
        label: null,
        url: "https://facebook.com/groups/391445661039396",
      },
      {
        kind: "instagram",
        label: null,
        url: "https://instagram.com/billetspin_tops",
      },
      {
        kind: "pinterest",
        label: null,
        url: "https://pinterest.com/billetspin1146",
      },
      {
        kind: "tiktok",
        label: null,
        url: "https://tiktok.com/@billetspin_edc",
      },
      {
        kind: "linkedin",
        label: null,
        url: "https://linkedin.com/company/79529608",
      },
    ],
    logo: {
      light: {
        cacheObjectPath:
          "imports/maker-logos/billetspin-light-60ab7493fc2472086b8da5fdfdf098686c8237ef9d59642ddae2e93ddf131318.png",
        contentType: "image/png",
        fileName: "billetspin-light.png",
        height: 598,
        sha256:
          "60ab7493fc2472086b8da5fdfdf098686c8237ef9d59642ddae2e93ddf131318",
        size: 162330,
        width: 688,
      },
    },
  },
  {
    slug: "fellhoelter",
    links: [
      {
        kind: "facebook",
        label: null,
        url: "https://facebook.com/brianfellhoelter",
      },
      {
        kind: "instagram",
        label: null,
        url: "https://instagram.com/brianfellhoelter",
      },
      {
        kind: "youtube",
        label: null,
        url: "https://youtube.com/channel/UCW6YK2QCxxCGQzuhrek9nNw",
      },
    ],
    logo: {
      dark: {
        cacheObjectPath:
          "imports/maker-logos/fellhoelter-dark-d74e12d5554c6276a763488933155b520eca467ac708cbbc45b5a506ad70a38c.png",
        contentType: "image/png",
        fileName: "fellhoelter-dark.png",
        height: 176,
        sha256:
          "d74e12d5554c6276a763488933155b520eca467ac708cbbc45b5a506ad70a38c",
        size: 128754,
        width: 960,
      },
      light: {
        cacheObjectPath:
          "imports/maker-logos/fellhoelter-light-e72bad9aa8a16eb7b6e46826fc31c9d634076cf7eece54ab9491d7bb342e5979.png",
        contentType: "image/png",
        fileName: "fellhoelter-light.png",
        height: 176,
        sha256:
          "e72bad9aa8a16eb7b6e46826fc31c9d634076cf7eece54ab9491d7bb342e5979",
        size: 94169,
        width: 960,
      },
    },
  },
  {
    slug: "nottingham-tactical",
    phone: "+16012778363",
    links: [
      {
        kind: "instagram",
        label: null,
        url: "https://instagram.com/nicholsdamascus",
      },
      {
        kind: "instagram",
        label: null,
        url: "https://instagram.com/blade_show",
      },
      {
        kind: "instagram",
        label: null,
        url: "https://instagram.com/nottinghamtactical",
      },
      {
        kind: "youtube",
        label: null,
        url: "https://youtube.com/user/bnott1974",
      },
      {
        kind: "facebook",
        label: null,
        url: "https://facebook.com/nottinghamtactical",
      },
    ],
    logo: {
      light: {
        cacheObjectPath:
          "imports/maker-logos/nottingham-tactical-light-161da09ca532f7321bb604e3376c1b93cda97b89dec2f56f214ab6c24506ded9.png",
        contentType: "image/png",
        fileName: "nottingham-tactical-light.png",
        height: 400,
        sha256:
          "161da09ca532f7321bb604e3376c1b93cda97b89dec2f56f214ab6c24506ded9",
        size: 169503,
        width: 330,
      },
    },
  },
  {
    slug: "karas-pen-co",
    links: [
      {
        kind: "facebook",
        label: null,
        url: "https://facebook.com/karaskustoms",
      },
      {
        kind: "instagram",
        label: null,
        url: "https://instagram.com/karaspencov2",
      },
      {
        kind: "youtube",
        label: null,
        url: "https://youtube.com/@KarasPenCompany",
      },
      {
        kind: "tiktok",
        label: null,
        url: "https://tiktok.com/@karaspencompany",
      },
    ],
    logo: {
      light: {
        cacheObjectPath:
          "imports/maker-logos/karas-pen-co-light-bbcbb32b3bb07c2352eba13dae72507e97411627ba049802df93e90f19295fbe.png",
        contentType: "image/png",
        fileName: "karas-pen-co-light.png",
        height: 125,
        sha256:
          "bbcbb32b3bb07c2352eba13dae72507e97411627ba049802df93e90f19295fbe",
        size: 20499,
        width: 100,
      },
    },
  },
  {
    slug: "machine-era",
    links: [],
    logo: {
      light: {
        cacheObjectPath:
          "imports/maker-logos/machine-era-light-a3fee07df187893b1bf0a40665c140198d6c2f2de7317b14e1cd742dd0430822.png",
        contentType: "image/png",
        fileName: "machine-era-light.png",
        height: 413,
        sha256:
          "a3fee07df187893b1bf0a40665c140198d6c2f2de7317b14e1cd742dd0430822",
        size: 31901,
        width: 734,
      },
    },
  },
  {
    slug: "big-idea-design",
    links: [
      {
        kind: "facebook",
        label: null,
        url: "https://facebook.com/BIGIDEADESIGNLLC",
      },
      {
        kind: "x",
        label: null,
        url: "https://twitter.com/bigidesign",
      },
      {
        kind: "instagram",
        label: null,
        url: "https://instagram.com/bigidesign",
      },
      {
        kind: "youtube",
        label: null,
        url: "https://youtube.com/channel/UCymeXUIZUSeBYx5bghfgiaA",
      },
    ],
    logo: {
      dark: {
        cacheObjectPath:
          "imports/maker-logos/big-idea-design-dark-77a00eb8f1b147be7b477c895789a2aaec86d0d3fcbac8cd83ecb4b63a11b3ef.png",
        contentType: "image/png",
        fileName: "big-idea-design-dark.png",
        height: 32,
        sha256:
          "77a00eb8f1b147be7b477c895789a2aaec86d0d3fcbac8cd83ecb4b63a11b3ef",
        size: 5099,
        width: 160,
      },
      light: {
        cacheObjectPath:
          "imports/maker-logos/big-idea-design-light-7afdb52c09ed51a266c598f0a603ed9f3fa92ef35cfb8015bf2f7282a165062f.png",
        contentType: "image/png",
        fileName: "big-idea-design-light.png",
        height: 32,
        sha256:
          "7afdb52c09ed51a266c598f0a603ed9f3fa92ef35cfb8015bf2f7282a165062f",
        size: 6609,
        width: 160,
      },
    },
  },
  {
    slug: "honey-badger-arsenal",
    links: [],
    logo: {
      dark: {
        cacheObjectPath:
          "imports/maker-logos/honey-badger-arsenal-dark-fdd81df3d000e905ddcd8bcc5966ade5e86b138dd35fd64f15d37020dcb4417b.png",
        contentType: "image/png",
        fileName: "honey-badger-arsenal-dark.png",
        height: 151,
        sha256:
          "fdd81df3d000e905ddcd8bcc5966ade5e86b138dd35fd64f15d37020dcb4417b",
        size: 52122,
        width: 471,
      },
      light: {
        cacheObjectPath:
          "imports/maker-logos/honey-badger-arsenal-light-44bb7777b89feaffd2a579a3273a85cdfb03bdb446f2d04c47f510f36bd31fef.png",
        contentType: "image/png",
        fileName: "honey-badger-arsenal-light.png",
        height: 151,
        sha256:
          "44bb7777b89feaffd2a579a3273a85cdfb03bdb446f2d04c47f510f36bd31fef",
        size: 30935,
        width: 471,
      },
    },
  },
  {
    slug: "aerocrafted",
    links: [
      {
        kind: "youtube",
        label: null,
        url: "https://youtube.com/@KnifeNerdery",
      },
      {
        kind: "instagram",
        label: null,
        url: "https://instagram.com/aerocrafted",
      },
      {
        kind: "facebook",
        label: null,
        url: "https://facebook.com/aerocrafted",
      },
    ],
    logo: {
      dark: {
        cacheObjectPath:
          "imports/maker-logos/aerocrafted-dark-26fd073e16c7754a3e5b7a0a67b5529e4b14b5ba34a3f0a3e2b6937d7f002841.png",
        contentType: "image/png",
        fileName: "aerocrafted-dark.png",
        height: 29,
        sha256:
          "26fd073e16c7754a3e5b7a0a67b5529e4b14b5ba34a3f0a3e2b6937d7f002841",
        size: 4991,
        width: 250,
      },
      light: {
        cacheObjectPath:
          "imports/maker-logos/aerocrafted-light-954e94075a551d9996713326908a2291b5bd7619142e19b708826378afc90116.png",
        contentType: "image/png",
        fileName: "aerocrafted-light.png",
        height: 29,
        sha256:
          "954e94075a551d9996713326908a2291b5bd7619142e19b708826378afc90116",
        size: 4789,
        width: 250,
      },
    },
  },
  {
    slug: "spoke-design",
    links: [
      {
        kind: "facebook",
        label: null,
        url: "https://facebook.com/spokepencils",
      },
      {
        kind: "instagram",
        label: null,
        url: "https://instagram.com/spokedesign",
      },
    ],
    logo: {
      light: {
        cacheObjectPath:
          "imports/maker-logos/spoke-design-light-dc4f07968c6ac7b05ee8d4a3e80348ec9ff8be5624c9189b95ad9aa893e14e6a.png",
        contentType: "image/png",
        fileName: "spoke-design-light.png",
        height: 214,
        sha256:
          "dc4f07968c6ac7b05ee8d4a3e80348ec9ff8be5624c9189b95ad9aa893e14e6a",
        size: 30572,
        width: 1024,
      },
    },
  },
  {
    slug: "koenig",
    links: [],
    logo: {
      dark: {
        cacheObjectPath:
          "imports/maker-logos/koenig-dark-c4f988d69aa65ca31fe1150b57148d8583c36aee8a49276ebdbce682e3c68ca2.png",
        contentType: "image/png",
        fileName: "koenig-dark.png",
        height: 529,
        sha256:
          "c4f988d69aa65ca31fe1150b57148d8583c36aee8a49276ebdbce682e3c68ca2",
        size: 7758,
        width: 497,
      },
      light: {
        cacheObjectPath:
          "imports/maker-logos/koenig-light-daa4aa16d3c66bf4350590f9f03329635f21ba9ebe425424dbffb28e43521e70.png",
        contentType: "image/png",
        fileName: "koenig-light.png",
        height: 529,
        sha256:
          "daa4aa16d3c66bf4350590f9f03329635f21ba9ebe425424dbffb28e43521e70",
        size: 7263,
        width: 497,
      },
    },
  },
  {
    slug: "ti2-design",
    links: [
      {
        kind: "instagram",
        label: null,
        url: "https://instagram.com/ti2design",
      },
      {
        kind: "facebook",
        label: null,
        url: "https://facebook.com/Ti2Design.MikeBond",
      },
    ],
    logo: {
      dark: {
        cacheObjectPath:
          "imports/maker-logos/ti2-design-dark-97feb6d12cac410e62ab1deb9fe23779bddb7414b9d39d8690bbda82874e1d8c.png",
        contentType: "image/png",
        fileName: "ti2-design-dark.png",
        height: 240,
        sha256:
          "97feb6d12cac410e62ab1deb9fe23779bddb7414b9d39d8690bbda82874e1d8c",
        size: 1156,
        width: 301,
      },
      light: {
        cacheObjectPath:
          "imports/maker-logos/ti2-design-light-e6593acbd838334392ba4ec2e6dadc6e93a35831f3d85194204ad010a10134b0.png",
        contentType: "image/png",
        fileName: "ti2-design-light.png",
        height: 240,
        sha256:
          "e6593acbd838334392ba4ec2e6dadc6e93a35831f3d85194204ad010a10134b0",
        size: 1188,
        width: 301,
      },
    },
  },
  {
    slug: "melrose-machine-works",
    links: [
      {
        kind: "instagram",
        label: null,
        url: "https://instagram.com/melrosemachineworks",
      },
      {
        kind: "youtube",
        label: null,
        url: "https://youtube.com/@MelroseMachineWorks",
      },
    ],
    logo: {
      light: {
        cacheObjectPath:
          "imports/maker-logos/melrose-machine-works-light-bfcfde8d150f5fc87e891c07abda25369e9de173512a87c60d4d72abcc251148.png",
        contentType: "image/png",
        fileName: "melrose-machine-works-light.png",
        height: 256,
        sha256:
          "bfcfde8d150f5fc87e891c07abda25369e9de173512a87c60d4d72abcc251148",
        size: 34618,
        width: 256,
      },
    },
  },
  {
    slug: "pencestry",
    links: [
      {
        kind: "instagram",
        label: null,
        url: "https://instagram.com/pencestry",
      },
      {
        kind: "reddit",
        label: null,
        url: "https://reddit.com/r/pencestry",
      },
      {
        kind: "youtube",
        label: null,
        url: "https://youtube.com/@Pencestry",
      },
    ],
    logo: {
      light: {
        cacheObjectPath:
          "imports/maker-logos/pencestry-light-fd3157842d0cbd87f6cf291e271f22c2d813bd92306353034ea56161f174def5.png",
        contentType: "image/png",
        fileName: "pencestry-light.png",
        height: 180,
        sha256:
          "fd3157842d0cbd87f6cf291e271f22c2d813bd92306353034ea56161f174def5",
        size: 3741,
        width: 180,
      },
    },
  },
  {
    slug: "cwandt",
    links: [
      {
        kind: "reddit",
        label: null,
        url: "https://reddit.com/r/cwandt",
      },
      {
        kind: "instagram",
        label: null,
        url: "https://instagram.com/charliewhiskeytango",
      },
      {
        kind: "discord",
        label: null,
        url: "https://discord.gg/4NFFD3tbnh",
      },
      {
        kind: "youtube",
        label: null,
        url: "https://youtube.com/@cwandt",
      },
      {
        kind: "tiktok",
        label: null,
        url: "https://tiktok.com/@cwandt",
      },
      {
        kind: "x",
        label: null,
        url: "https://twitter.com/cwandt",
      },
      {
        kind: "youtube",
        label: null,
        url: "https://youtube.com/@cwt1746",
      },
    ],
    logo: {
      light: {
        cacheObjectPath:
          "imports/maker-logos/cwandt-light-a023e48a6553ceba18b199925952f1496db62023349a18a3e739ac1dc01eb814.png",
        contentType: "image/png",
        fileName: "cwandt-light.png",
        height: 24,
        sha256:
          "a023e48a6553ceba18b199925952f1496db62023349a18a3e739ac1dc01eb814",
        size: 343,
        width: 24,
      },
    },
  },
  {
    slug: "studio-neat",
    links: [
      {
        kind: "instagram",
        label: null,
        url: "https://instagram.com/studioneat",
      },
      {
        kind: "threads",
        label: null,
        url: "https://threads.net/@studioneat",
      },
      {
        kind: "bluesky",
        label: null,
        url: "https://bsky.app/profile/did:plc:oxl6rqp53w7mtli4bwusv46t",
      },
    ],
    logo: {
      dark: {
        cacheObjectPath:
          "imports/maker-logos/studio-neat-dark-0724fc39fe7952ee3d703d13eba534eae7e97bbba25e6920021ff3c5fa8aca97.png",
        contentType: "image/png",
        fileName: "studio-neat-dark.png",
        height: 120,
        sha256:
          "0724fc39fe7952ee3d703d13eba534eae7e97bbba25e6920021ff3c5fa8aca97",
        size: 3202,
        width: 120,
      },
      light: {
        cacheObjectPath:
          "imports/maker-logos/studio-neat-light-4511f5ee2d4f298fd0270fa41ba423bc2ab9cabb1f37996a5671323db598bc3e.png",
        contentType: "image/png",
        fileName: "studio-neat-light.png",
        height: 1024,
        sha256:
          "4511f5ee2d4f298fd0270fa41ba423bc2ab9cabb1f37996a5671323db598bc3e",
        size: 37222,
        width: 1024,
      },
    },
  },
  {
    slug: "oz-machine-company",
    links: [
      {
        kind: "facebook",
        label: null,
        url: "https://facebook.com/ozmachinecompany",
      },
      {
        kind: "instagram",
        label: null,
        url: "https://instagram.com/ozmachinecompany",
      },
      {
        kind: "youtube",
        label: null,
        url: "https://youtube.com/channel/UC13-WaNSPgFG4Z0LvY9dNQw",
      },
    ],
    logo: {
      dark: {
        cacheObjectPath:
          "imports/maker-logos/oz-machine-company-dark-c142d0adc9c0740c077adf09d4e609f5331213742265a3dd7aa99b2894b4f70d.png",
        contentType: "image/png",
        fileName: "oz-machine-company-dark.png",
        height: 150,
        sha256:
          "c142d0adc9c0740c077adf09d4e609f5331213742265a3dd7aa99b2894b4f70d",
        size: 16325,
        width: 150,
      },
      light: {
        cacheObjectPath:
          "imports/maker-logos/oz-machine-company-light-9aa5546f97c3aa38ad4c31654b2d6cf27b02ba8dd7f0eeef76d1b59b5137f27e.png",
        contentType: "image/png",
        fileName: "oz-machine-company-light.png",
        height: 150,
        sha256:
          "9aa5546f97c3aa38ad4c31654b2d6cf27b02ba8dd7f0eeef76d1b59b5137f27e",
        size: 19936,
        width: 150,
      },
    },
  },
  {
    slug: "hypercut-mfg",
    links: [
      {
        kind: "instagram",
        label: null,
        url: "https://instagram.com/hypercut_manufacturing",
      },
    ],
    logo: {
      light: {
        cacheObjectPath:
          "imports/maker-logos/hypercut-mfg-light-2df68cbc45c986b0baf151283daae3f56d0f07c427ead30f51aac3306404dbf0.png",
        contentType: "image/png",
        fileName: "hypercut-mfg-light.png",
        height: 295,
        sha256:
          "2df68cbc45c986b0baf151283daae3f56d0f07c427ead30f51aac3306404dbf0",
        size: 61581,
        width: 1024,
      },
    },
  },
  {
    slug: "ajoto",
    links: [
      {
        kind: "pinterest",
        label: null,
        url: "https://pinterest.co.uk/ajoto",
      },
      {
        kind: "instagram",
        label: null,
        url: "https://instagram.com/ajoto",
      },
      {
        kind: "youtube",
        label: null,
        url: "https://youtube.com/channel/UCtqIJpBSt26OA_s-wiQJVEw",
      },
    ],
    logo: {
      dark: {
        cacheObjectPath:
          "imports/maker-logos/ajoto-dark-bd1804e7c510013761854b131a4ca02bda07e3411a324f4bc300f3ade6d9cd55.png",
        contentType: "image/png",
        fileName: "ajoto-dark.png",
        height: 828,
        sha256:
          "bd1804e7c510013761854b131a4ca02bda07e3411a324f4bc300f3ade6d9cd55",
        size: 43447,
        width: 738,
      },
      light: {
        cacheObjectPath:
          "imports/maker-logos/ajoto-light-284c1b6d8034a668609135b1fb5bb2cc9fa09d1f0dd3290d7e6806b20d8e4eb3.png",
        contentType: "image/png",
        fileName: "ajoto-light.png",
        height: 828,
        sha256:
          "284c1b6d8034a668609135b1fb5bb2cc9fa09d1f0dd3290d7e6806b20d8e4eb3",
        size: 59789,
        width: 738,
      },
    },
  },
  {
    slug: "wingback",
    links: [
      {
        kind: "facebook",
        label: null,
        url: "https://facebook.com/WingbackCustom",
      },
      {
        kind: "instagram",
        label: null,
        url: "https://instagram.com/wearewingback",
      },
      {
        kind: "pinterest",
        label: null,
        url: "https://pinterest.com/WeAreWingback",
      },
      {
        kind: "youtube",
        label: null,
        url: "https://youtube.com/channel/UCt0-_WZvFs0tCacuyXNaJzg",
      },
    ],
    logo: {
      dark: {
        cacheObjectPath:
          "imports/maker-logos/wingback-dark-5b1efec60cf8dcca4c5df2c43080f56f7675c48146103240e41b6a09ee32b6a3.png",
        contentType: "image/png",
        fileName: "wingback-dark.png",
        height: 343,
        sha256:
          "5b1efec60cf8dcca4c5df2c43080f56f7675c48146103240e41b6a09ee32b6a3",
        size: 19897,
        width: 907,
      },
      light: {
        cacheObjectPath:
          "imports/maker-logos/wingback-light-434deb84f8dc390e8ab429a1a8c86fc6a729decc699426108e03e9a64190aff5.png",
        contentType: "image/png",
        fileName: "wingback-light.png",
        height: 343,
        sha256:
          "434deb84f8dc390e8ab429a1a8c86fc6a729decc699426108e03e9a64190aff5",
        size: 20884,
        width: 907,
      },
    },
  },
  {
    slug: "araki-f-machine",
    links: [],
    logo: {
      dark: {
        cacheObjectPath:
          "imports/maker-logos/araki-f-machine-dark-a5eb12ff7ee16f5dc4b641cbbcbadc306f2b6c85fab377e2dfc05a04a610a196.png",
        contentType: "image/png",
        fileName: "araki-f-machine-dark.png",
        height: 283,
        sha256:
          "a5eb12ff7ee16f5dc4b641cbbcbadc306f2b6c85fab377e2dfc05a04a610a196",
        size: 7434,
        width: 200,
      },
      light: {
        cacheObjectPath:
          "imports/maker-logos/araki-f-machine-light-5bbf3aec29e6b77878eb3eb43030aaeb2e0c8279903bb325f3607d5abae400a9.png",
        contentType: "image/png",
        fileName: "araki-f-machine-light.png",
        height: 283,
        sha256:
          "5bbf3aec29e6b77878eb3eb43030aaeb2e0c8279903bb325f3607d5abae400a9",
        size: 7420,
        width: 200,
      },
    },
  },
  {
    slug: "arno-bernard-pens",
    links: [],
    logo: {
      light: {
        cacheObjectPath:
          "imports/maker-logos/arno-bernard-pens-light-9930ef6f79ea0d630c181668894e68d4bd0ba22362409afd811b8e3450d92b32.png",
        contentType: "image/png",
        fileName: "arno-bernard-pens-light.png",
        height: 360,
        sha256:
          "9930ef6f79ea0d630c181668894e68d4bd0ba22362409afd811b8e3450d92b32",
        size: 104454,
        width: 1024,
      },
    },
  },
  {
    slug: "herman-knives",
    links: [],
    logo: {
      dark: {
        cacheObjectPath:
          "imports/maker-logos/herman-knives-dark-8e5f8871822f1cd1f39d1db2699cf20eecb0dd11c55da721c2aa5845ffb0b7b6.png",
        contentType: "image/png",
        fileName: "herman-knives-dark.png",
        height: 163,
        sha256:
          "8e5f8871822f1cd1f39d1db2699cf20eecb0dd11c55da721c2aa5845ffb0b7b6",
        size: 15321,
        width: 840,
      },
      light: {
        cacheObjectPath:
          "imports/maker-logos/herman-knives-light-688bca04137bf0698aa4335f18e6fc8b34b37e502408d17b5fab0818e16ebb31.png",
        contentType: "image/png",
        fileName: "herman-knives-light.png",
        height: 163,
        sha256:
          "688bca04137bf0698aa4335f18e6fc8b34b37e502408d17b5fab0818e16ebb31",
        size: 12379,
        width: 840,
      },
    },
  },
  {
    slug: "sunderland-machine-works",
    links: [],
    logo: {
      light: {
        cacheObjectPath:
          "imports/maker-logos/sunderland-machine-works-light-f1cce29243c75b54240b2ac02cd857726c03bd316bd657347b4b28243906ef72.png",
        contentType: "image/png",
        fileName: "sunderland-machine-works-light.png",
        height: 100,
        sha256:
          "f1cce29243c75b54240b2ac02cd857726c03bd316bd657347b4b28243906ef72",
        size: 25765,
        width: 300,
      },
    },
  },
  {
    slug: "tuff-writer",
    links: [
      {
        kind: "facebook",
        label: null,
        url: "https://facebook.com/tuffwriter",
      },
      {
        kind: "x",
        label: null,
        url: "https://twitter.com/tuffwriter",
      },
      {
        kind: "instagram",
        label: null,
        url: "https://instagram.com/tuffwriter",
      },
      {
        kind: "threads",
        label: null,
        url: "https://threads.com/@tuffwriter",
      },
      {
        kind: "youtube",
        label: null,
        url: "https://youtube.com/channel/UCDjyPv107nbionSCeS9rK3Q",
      },
      {
        kind: "reddit",
        label: null,
        url: "https://reddit.com/user/tuffwriter",
      },
      {
        kind: "youtube",
        label: null,
        url: "https://youtube.com/@TuffWriterPens",
      },
    ],
    logo: {
      light: {
        cacheObjectPath:
          "imports/maker-logos/tuff-writer-light-61d54d3942176f607863f85f9fb7bd0afb2661bf6bf0c3a398d6f50d5e17ce59.png",
        contentType: "image/png",
        fileName: "tuff-writer-light.png",
        height: 540,
        sha256:
          "61d54d3942176f607863f85f9fb7bd0afb2661bf6bf0c3a398d6f50d5e17ce59",
        size: 107294,
        width: 482,
      },
    },
  },
  {
    slug: "prometheus-writes",
    links: [
      {
        kind: "youtube",
        label: null,
        url: "https://youtube.com/@prometheuslights",
      },
      {
        kind: "facebook",
        label: null,
        url: "https://facebook.com/Prometheus-Lights-156715154404619",
      },
      {
        kind: "x",
        label: null,
        url: "https://twitter.com/@darksucks",
      },
      {
        kind: "youtube",
        label: null,
        url: "https://youtube.com/user/archer6817j",
      },
      {
        kind: "instagram",
        label: null,
        url: "https://instagram.com/prometheuslights",
      },
    ],
    logo: {
      dark: {
        cacheObjectPath:
          "imports/maker-logos/prometheus-writes-dark-7fcd08f4d7698c30828ddcf59bf95f7d9bc1c9607b718d7f5fd5117a28e49ffa.png",
        contentType: "image/png",
        fileName: "prometheus-writes-dark.png",
        height: 158,
        sha256:
          "7fcd08f4d7698c30828ddcf59bf95f7d9bc1c9607b718d7f5fd5117a28e49ffa",
        size: 11483,
        width: 1024,
      },
      light: {
        cacheObjectPath:
          "imports/maker-logos/prometheus-writes-light-ef67c809245dcaae9cec7db57e47e7bab988a4ade5e3f01214187b590d968e2e.png",
        contentType: "image/png",
        fileName: "prometheus-writes-light.png",
        height: 158,
        sha256:
          "ef67c809245dcaae9cec7db57e47e7bab988a4ade5e3f01214187b590d968e2e",
        size: 10408,
        width: 1024,
      },
    },
  },
  {
    slug: "baronfig",
    links: [
      {
        kind: "instagram",
        label: null,
        url: "https://instagram.com/baronfig",
      },
    ],
    logo: {
      light: {
        cacheObjectPath:
          "imports/maker-logos/baronfig-light-2f113bebd673c9b407dda113f7d37dd29fcb967fd618a392ef5c24174822e65a.png",
        contentType: "image/png",
        fileName: "baronfig-light.png",
        height: 570,
        sha256:
          "2f113bebd673c9b407dda113f7d37dd29fcb967fd618a392ef5c24174822e65a",
        size: 30748,
        width: 1024,
      },
    },
  },
  {
    slug: "ensso",
    links: [
      {
        kind: "facebook",
        label: null,
        url: "https://facebook.com/enssodesign",
      },
      {
        kind: "youtube",
        label: null,
        url: "https://youtube.com/channel/UC4XnLkBRBGzhtaXFAA-HVkA",
      },
      {
        kind: "instagram",
        label: null,
        url: "https://instagram.com/enssopens",
      },
    ],
    logo: {
      dark: {
        cacheObjectPath:
          "imports/maker-logos/ensso-dark-504b4dd2067c7a7e8f325e39bf955ba2a4bb570c7c0790b14919bc8c897d5894.png",
        contentType: "image/png",
        fileName: "ensso-dark.png",
        height: 98,
        sha256:
          "504b4dd2067c7a7e8f325e39bf955ba2a4bb570c7c0790b14919bc8c897d5894",
        size: 3935,
        width: 356,
      },
      light: {
        cacheObjectPath:
          "imports/maker-logos/ensso-light-283c55b946cae3c083bd2e487585e7e1fa15d38b627db142959c55ace0650ef8.png",
        contentType: "image/png",
        fileName: "ensso-light.png",
        height: 98,
        sha256:
          "283c55b946cae3c083bd2e487585e7e1fa15d38b627db142959c55ace0650ef8",
        size: 3600,
        width: 356,
      },
    },
  },
  {
    slug: "magnus",
    links: [
      {
        kind: "website",
        label: null,
        url: "https://magnuspens.com",
      },
    ],
    logo: {
      light: {
        cacheObjectPath:
          "imports/maker-logos/magnus-light-4833e5ec853163382e8e38585aae73ccb6d73b59ab2d6234fbc82434f6eb8f55.png",
        contentType: "image/png",
        fileName: "magnus-light.png",
        height: 237,
        sha256:
          "4833e5ec853163382e8e38585aae73ccb6d73b59ab2d6234fbc82434f6eb8f55",
        size: 78980,
        width: 1024,
      },
    },
  },
  {
    slug: "mig-shed",
    links: [
      {
        kind: "facebook",
        label: null,
        url: "https://facebook.com/MigShed",
      },
      {
        kind: "instagram",
        label: null,
        url: "https://instagram.com/marks_innovative_gear",
      },
      {
        kind: "youtube",
        label: null,
        url: "https://youtube.com/channel/UCRxYOJwW9ikZiROUeHF3Z2g",
      },
      {
        kind: "kickstarter",
        label: null,
        url: "https://kickstarter.com/projects/migpen/click-pen-and-pencil-by-mig",
      },
      {
        kind: "facebook",
        label: null,
        url: "https://facebook.com/groups/592590677799367",
      },
    ],
    logo: {
      light: {
        cacheObjectPath:
          "imports/maker-logos/mig-shed-light-41d0ad010675466705071069b6a557e84085b53bf73ccf5d03c81d5dc20d9925.png",
        contentType: "image/png",
        fileName: "mig-shed-light.png",
        height: 32,
        sha256:
          "41d0ad010675466705071069b6a557e84085b53bf73ccf5d03c81d5dc20d9925",
        size: 1004,
        width: 32,
      },
    },
  },
  {
    slug: "everyman",
    links: [
      {
        kind: "facebook",
        label: null,
        url: "https://facebook.com/everymanco",
      },
      {
        kind: "pinterest",
        label: null,
        url: "https://pinterest.com/everymanco",
      },
      {
        kind: "instagram",
        label: null,
        url: "https://instagram.com/everyman_co",
      },
      {
        kind: "linkedin",
        label: null,
        url: "https://linkedin.com/company/everymanco",
      },
    ],
    logo: {
      dark: {
        cacheObjectPath:
          "imports/maker-logos/everyman-dark-3dde27a1745eee50f2f8f5991e8ff570970a376f5184bf53332893935927c5c4.png",
        contentType: "image/png",
        fileName: "everyman-dark.png",
        height: 64,
        sha256:
          "3dde27a1745eee50f2f8f5991e8ff570970a376f5184bf53332893935927c5c4",
        size: 3252,
        width: 472,
      },
      light: {
        cacheObjectPath:
          "imports/maker-logos/everyman-light-c8d8374ce824bf4e094002bd20d4f14155b3f43b3d2ec5daaf1c58c42a16286e.png",
        contentType: "image/png",
        fileName: "everyman-light.png",
        height: 64,
        sha256:
          "c8d8374ce824bf4e094002bd20d4f14155b3f43b3d2ec5daaf1c58c42a16286e",
        size: 3045,
        width: 472,
      },
    },
  },
  {
    slug: "everyday-karas",
    links: [
      {
        kind: "facebook",
        label: null,
        url: "https://facebook.com/everydaykaras",
      },
      {
        kind: "instagram",
        label: null,
        url: "https://instagram.com/everydaykaras",
      },
      {
        kind: "youtube",
        label: null,
        url: "https://youtube.com/@everydaykaras",
      },
    ],
    logo: {
      light: {
        cacheObjectPath:
          "imports/maker-logos/everyday-karas-light-d3ec5e4f0ffd00e4cc286aee5b55550e09725fc6797c70ee8b195911ec902028.png",
        contentType: "image/png",
        fileName: "everyday-karas-light.png",
        height: 125,
        sha256:
          "d3ec5e4f0ffd00e4cc286aee5b55550e09725fc6797c70ee8b195911ec902028",
        size: 11362,
        width: 125,
      },
    },
  },
  {
    slug: "that-dutch-pen-guy",
    links: [
      {
        kind: "instagram",
        label: null,
        url: "https://instagram.com/thatdutchpenguy",
      },
    ],
  },
  {
    slug: "hungoblin",
    links: [
      {
        kind: "instagram",
        label: null,
        url: "https://instagram.com/hungoblin",
      },
    ],
  },
  {
    slug: "blackside-customs",
    links: [
      {
        kind: "facebook",
        label: null,
        url: "https://facebook.com/profile.php",
      },
      {
        kind: "instagram",
        label: null,
        url: "https://instagram.com/blackside_customs",
      },
      {
        kind: "facebook",
        label: null,
        url: "https://facebook.com/people/Blackside-Customs/100064650560841",
      },
    ],
    logo: {
      dark: {
        cacheObjectPath:
          "imports/maker-logos/blackside-customs-dark-6f6efbf4f77ee4b77a50d3e082607d94e8134c364a26c4668b59d390a0839420.png",
        contentType: "image/png",
        fileName: "blackside-customs-dark.png",
        height: 99,
        sha256:
          "6f6efbf4f77ee4b77a50d3e082607d94e8134c364a26c4668b59d390a0839420",
        size: 11331,
        width: 314,
      },
      light: {
        cacheObjectPath:
          "imports/maker-logos/blackside-customs-light-f48590a917bc2468e72556a7b9c2d7ff6bc674839ea87b2d2d9297b17454dcf1.png",
        contentType: "image/png",
        fileName: "blackside-customs-light.png",
        height: 99,
        sha256:
          "f48590a917bc2468e72556a7b9c2d7ff6bc674839ea87b2d2d9297b17454dcf1",
        size: 8940,
        width: 314,
      },
    },
  },
  {
    slug: "makar-tools",
    links: [
      {
        kind: "facebook",
        label: null,
        url: "https://facebook.com/makarknives",
      },
      {
        kind: "instagram",
        label: null,
        url: "https://instagram.com/makar_tools",
      },
    ],
    logo: {
      dark: {
        cacheObjectPath:
          "imports/maker-logos/makar-tools-dark-2b841fbf231fcecd2fab3403a417f6a4b38ef640ca7470a58c05c113833888c1.png",
        contentType: "image/png",
        fileName: "makar-tools-dark.png",
        height: 50,
        sha256:
          "2b841fbf231fcecd2fab3403a417f6a4b38ef640ca7470a58c05c113833888c1",
        size: 9912,
        width: 185,
      },
      light: {
        cacheObjectPath:
          "imports/maker-logos/makar-tools-light-232fb388266d40c316ab6c0cd722e8c5864e057648bd713c20a3710a4f827a81.png",
        contentType: "image/png",
        fileName: "makar-tools-light.png",
        height: 50,
        sha256:
          "232fb388266d40c316ab6c0cd722e8c5864e057648bd713c20a3710a4f827a81",
        size: 7214,
        width: 185,
      },
    },
  },
  {
    slug: "kasama",
    links: [
      {
        kind: "instagram",
        label: null,
        url: "https://instagram.com/kasamaph",
      },
    ],
  },
  {
    slug: "the-sjv-workshop",
    links: [],
    logo: {
      light: {
        cacheObjectPath:
          "imports/maker-logos/the-sjv-workshop-light-dcb6935157b73d7bce2b95aa7c49c236bbdbd2422166ed5654c54de4e189cfc6.png",
        contentType: "image/png",
        fileName: "the-sjv-workshop-light.png",
        height: 207,
        sha256:
          "dcb6935157b73d7bce2b95aa7c49c236bbdbd2422166ed5654c54de4e189cfc6",
        size: 70533,
        width: 207,
      },
    },
  },
  {
    slug: "thorn-mill",
    links: [
      {
        kind: "facebook",
        label: null,
        url: "https://facebook.com/thornmill",
      },
      {
        kind: "instagram",
        label: null,
        url: "https://instagram.com/thorn_mill",
      },
      {
        kind: "youtube",
        label: null,
        url: "https://youtube.com/@thornmill",
      },
      {
        kind: "tiktok",
        label: null,
        url: "https://tiktok.com/@thorn.mill",
      },
      {
        kind: "pinterest",
        label: null,
        url: "https://tr.pinterest.com/thorn_mill",
      },
    ],
    logo: {
      dark: {
        cacheObjectPath:
          "imports/maker-logos/thorn-mill-dark-c09e0334a49a62dfd5de8f73f1ec5ed2220097cbff7e40fd75cd74c26dd795f3.png",
        contentType: "image/png",
        fileName: "thorn-mill-dark.png",
        height: 854,
        sha256:
          "c09e0334a49a62dfd5de8f73f1ec5ed2220097cbff7e40fd75cd74c26dd795f3",
        size: 148255,
        width: 849,
      },
      light: {
        cacheObjectPath:
          "imports/maker-logos/thorn-mill-light-9db20eb234505116e3ab5bc4f5c7c84feab129f9b10715ef4862f0bd28a50e5d.png",
        contentType: "image/png",
        fileName: "thorn-mill-light.png",
        height: 854,
        sha256:
          "9db20eb234505116e3ab5bc4f5c7c84feab129f9b10715ef4862f0bd28a50e5d",
        size: 165075,
        width: 849,
      },
    },
  },
  {
    slug: "kyuseido",
    links: [
      {
        kind: "instagram",
        label: null,
        url: "https://instagram.com/kyuseido",
      },
    ],
    logo: {
      light: {
        cacheObjectPath:
          "imports/maker-logos/kyuseido-light-99028a8085997f1fe0fdfc41512c03519acfb6bc9918457991378c8456bdbbb5.png",
        contentType: "image/png",
        fileName: "kyuseido-light.png",
        height: 708,
        sha256:
          "99028a8085997f1fe0fdfc41512c03519acfb6bc9918457991378c8456bdbbb5",
        size: 35794,
        width: 708,
      },
    },
  },
  {
    slug: "conid",
    links: [
      {
        kind: "facebook",
        label: null,
        url: "https://facebook.com/Conidpen",
      },
      {
        kind: "instagram",
        label: null,
        url: "https://instagram.com/conidpen",
      },
      {
        kind: "youtube",
        label: null,
        url: "https://youtube.com/channel/UCpe_xuRDJbvmiz9DBrsOzWQ",
      },
    ],
    logo: {
      dark: {
        cacheObjectPath:
          "imports/maker-logos/conid-dark-cfaa1a28cddd608c26936aed9be330a61570310dfb90a85fd83eef8badcacc9d.png",
        contentType: "image/png",
        fileName: "conid-dark.png",
        height: 320,
        sha256:
          "cfaa1a28cddd608c26936aed9be330a61570310dfb90a85fd83eef8badcacc9d",
        size: 45199,
        width: 305,
      },
      light: {
        cacheObjectPath:
          "imports/maker-logos/conid-light-965cb01cd8c1174ddefb5c57af4e67922ac0d4ecbbd7dde64e051f9fde7a68ee.png",
        contentType: "image/png",
        fileName: "conid-light.png",
        height: 320,
        sha256:
          "965cb01cd8c1174ddefb5c57af4e67922ac0d4ecbbd7dde64e051f9fde7a68ee",
        size: 41281,
        width: 305,
      },
    },
  },
  {
    slug: "gravitas",
    links: [],
    logo: {
      dark: {
        cacheObjectPath:
          "imports/maker-logos/gravitas-dark-70efe6afa4e04b89f4299f996645290ceb01f15210107f3313ba3ce81fee379d.png",
        contentType: "image/png",
        fileName: "gravitas-dark.png",
        height: 118,
        sha256:
          "70efe6afa4e04b89f4299f996645290ceb01f15210107f3313ba3ce81fee379d",
        size: 3645,
        width: 100,
      },
      light: {
        cacheObjectPath:
          "imports/maker-logos/gravitas-light-712d9e1f89f30c8e4db851f9dae9b1b4c6ed75ba6d10a494f7507b8d39e517d3.png",
        contentType: "image/png",
        fileName: "gravitas-light.png",
        height: 118,
        sha256:
          "712d9e1f89f30c8e4db851f9dae9b1b4c6ed75ba6d10a494f7507b8d39e517d3",
        size: 5060,
        width: 100,
      },
    },
  },
  {
    slug: "namisu",
    links: [],
    logo: {
      dark: {
        cacheObjectPath:
          "imports/maker-logos/namisu-dark-8f2ad7fbff9c203eca40a5ff203115d095a8008bddb013a919da4a31dbea7b76.png",
        contentType: "image/png",
        fileName: "namisu-dark.png",
        height: 57,
        sha256:
          "8f2ad7fbff9c203eca40a5ff203115d095a8008bddb013a919da4a31dbea7b76",
        size: 3363,
        width: 321,
      },
      light: {
        cacheObjectPath:
          "imports/maker-logos/namisu-light-12a048eca9cbb9c7a76121b4af14299ce6e019eeed61e874af74e6bb0fc3c0a3.png",
        contentType: "image/png",
        fileName: "namisu-light.png",
        height: 57,
        sha256:
          "12a048eca9cbb9c7a76121b4af14299ce6e019eeed61e874af74e6bb0fc3c0a3",
        size: 3336,
        width: 321,
      },
    },
  },
  {
    slug: "dmitry-streltsov",
    links: [],
    logo: {
      dark: {
        cacheObjectPath:
          "imports/maker-logos/dmitry-streltsov-dark-c47b8f4d50d569134fe9e930a50cbd948e6086d277b8a89fd19e897d3589881b.png",
        contentType: "image/png",
        fileName: "dmitry-streltsov-dark.png",
        height: 49,
        sha256:
          "c47b8f4d50d569134fe9e930a50cbd948e6086d277b8a89fd19e897d3589881b",
        size: 1836,
        width: 200,
      },
      light: {
        cacheObjectPath:
          "imports/maker-logos/dmitry-streltsov-light-87f8e7139a331c7a567ba41e67dcdba78f9965ce6e80b8dfd21575c2aa6e9e43.png",
        contentType: "image/png",
        fileName: "dmitry-streltsov-light.png",
        height: 49,
        sha256:
          "87f8e7139a331c7a567ba41e67dcdba78f9965ce6e80b8dfd21575c2aa6e9e43",
        size: 1663,
        width: 200,
      },
    },
  },
  {
    slug: "sergey-rogovets",
    links: [
      {
        kind: "facebook",
        label: null,
        url: "https://facebook.com/sergey.rogovets",
      },
      {
        kind: "x",
        label: null,
        url: "https://twitter.com/extremaddiction",
      },
      {
        kind: "instagram",
        label: null,
        url: "https://instagram.com/rogovets_custom",
      },
      {
        kind: "youtube",
        label: null,
        url: "https://youtube.com/c/SergeyRogovets",
      },
    ],
    logo: {
      light: {
        cacheObjectPath:
          "imports/maker-logos/sergey-rogovets-light-1306d5da5d8eea72f690c0238d0ed48bc0880aad67d725fcc18adf2b6dc465be.png",
        contentType: "image/png",
        fileName: "sergey-rogovets-light.png",
        height: 300,
        sha256:
          "1306d5da5d8eea72f690c0238d0ed48bc0880aad67d725fcc18adf2b6dc465be",
        size: 63566,
        width: 300,
      },
    },
  },
  {
    slug: "pawel-pilnik-pilecki",
    links: [
      {
        kind: "instagram",
        label: null,
        url: "https://instagram.com/pawelpilnikpilecki",
      },
    ],
  },
  {
    slug: "novel-carry",
    links: [
      {
        kind: "website",
        label: null,
        url: "https://store.novelcarry.com",
      },
      {
        kind: "instagram",
        label: null,
        url: "https://instagram.com/novel_carry",
      },
    ],
    logo: {
      dark: {
        cacheObjectPath:
          "imports/maker-logos/novel-carry-dark-d4b949fc3bd88410991e91689e9652e9110ee003d15e20df653e8c3f0214f73c.png",
        contentType: "image/png",
        fileName: "novel-carry-dark.png",
        height: 660,
        sha256:
          "d4b949fc3bd88410991e91689e9652e9110ee003d15e20df653e8c3f0214f73c",
        size: 28031,
        width: 660,
      },
      light: {
        cacheObjectPath:
          "imports/maker-logos/novel-carry-light-d52097a2f62e90d4ec465e9f987cad7e1d11910f2cc56815dec354bd0bfcb552.png",
        contentType: "image/png",
        fileName: "novel-carry-light.png",
        height: 660,
        sha256:
          "d52097a2f62e90d4ec465e9f987cad7e1d11910f2cc56815dec354bd0bfcb552",
        size: 23864,
        width: 660,
      },
    },
  },
  {
    slug: "umburry",
    phone: "+17173791273",
    links: [
      {
        kind: "facebook",
        label: null,
        url: "https://facebook.com/umburry",
      },
      {
        kind: "instagram",
        label: null,
        url: "https://instagram.com/umburry",
      },
    ],
    logo: {
      light: {
        cacheObjectPath:
          "imports/maker-logos/umburry-light-c6f37b1dd03421f082a1270758146c0943cf08f3ff50fd039e02d196a8bcccf1.png",
        contentType: "image/png",
        fileName: "umburry-light.png",
        height: 105,
        sha256:
          "c6f37b1dd03421f082a1270758146c0943cf08f3ff50fd039e02d196a8bcccf1",
        size: 4497,
        width: 98,
      },
    },
  },
  {
    slug: "blank-forces",
    phone: "+14248351447",
    links: [
      {
        kind: "instagram",
        label: null,
        url: "https://instagram.com/blankforces",
      },
      {
        kind: "facebook",
        label: null,
        url: "https://facebook.com/blankforces",
      },
      {
        kind: "pinterest",
        label: null,
        url: "https://pinterest.com/blankforces",
      },
      {
        kind: "youtube",
        label: null,
        url: "https://youtube.com/c/Blankforces",
      },
      {
        kind: "tiktok",
        label: null,
        url: "https://tiktok.com/@blankforces",
      },
      {
        kind: "x",
        label: null,
        url: "https://x.com/BlankForces",
      },
      {
        kind: "linkedin",
        label: null,
        url: "https://linkedin.com/company/112425365",
      },
    ],
    logo: {
      dark: {
        cacheObjectPath:
          "imports/maker-logos/blank-forces-dark-068b6d5bc9bcdc3c70531cb46870827cafab5a41007c8ec1eaa5133771b179c6.png",
        contentType: "image/png",
        fileName: "blank-forces-dark.png",
        height: 176,
        sha256:
          "068b6d5bc9bcdc3c70531cb46870827cafab5a41007c8ec1eaa5133771b179c6",
        size: 48415,
        width: 675,
      },
      light: {
        cacheObjectPath:
          "imports/maker-logos/blank-forces-light-d9371a079852d4ed3cce6ca04fba20bf335a9ced184a4f4e39cfffd8da55f623.png",
        contentType: "image/png",
        fileName: "blank-forces-light.png",
        height: 176,
        sha256:
          "d9371a079852d4ed3cce6ca04fba20bf335a9ced184a4f4e39cfffd8da55f623",
        size: 41280,
        width: 675,
      },
    },
  },
  {
    slug: "kap-edc",
    links: [],
    logo: {
      dark: {
        cacheObjectPath:
          "imports/maker-logos/kap-edc-dark-f8e44f3a9af822f2fc7fe855a040d3c8bba9d8fe53d0e75256cc4ca2c2043344.png",
        contentType: "image/png",
        fileName: "kap-edc-dark.png",
        height: 136,
        sha256:
          "f8e44f3a9af822f2fc7fe855a040d3c8bba9d8fe53d0e75256cc4ca2c2043344",
        size: 1702,
        width: 170,
      },
      light: {
        cacheObjectPath:
          "imports/maker-logos/kap-edc-light-f9f8a10560dbe8fdbbadf0b92f90e8c9d857762c649f2de8b89060dfbbce67f2.png",
        contentType: "image/png",
        fileName: "kap-edc-light.png",
        height: 136,
        sha256:
          "f9f8a10560dbe8fdbbadf0b92f90e8c9d857762c649f2de8b89060dfbbce67f2",
        size: 2470,
        width: 170,
      },
    },
  },
  {
    slug: "clean-edc",
    links: [],
    logo: {
      dark: {
        cacheObjectPath:
          "imports/maker-logos/clean-edc-dark-29e8d3a031e3d5654d2309132d937345f5ac7096fc97cf11ebea09ede2b1698f.png",
        contentType: "image/png",
        fileName: "clean-edc-dark.png",
        height: 243,
        sha256:
          "29e8d3a031e3d5654d2309132d937345f5ac7096fc97cf11ebea09ede2b1698f",
        size: 17310,
        width: 588,
      },
      light: {
        cacheObjectPath:
          "imports/maker-logos/clean-edc-light-51f06ab2f0991019c7bd2ee5e0605aae0f4b703672aeb0ed63e0f3355ccf3b98.png",
        contentType: "image/png",
        fileName: "clean-edc-light.png",
        height: 243,
        sha256:
          "51f06ab2f0991019c7bd2ee5e0605aae0f4b703672aeb0ed63e0f3355ccf3b98",
        size: 32452,
        width: 588,
      },
    },
  },
  {
    slug: "fidgetboy",
    links: [
      {
        kind: "facebook",
        label: null,
        url: "https://facebook.com/groups/3627297087595447",
      },
      {
        kind: "instagram",
        label: null,
        url: "https://instagram.com/fidgetboy3d",
      },
    ],
    logo: {
      dark: {
        cacheObjectPath:
          "imports/maker-logos/fidgetboy-dark-da2485dbe74b86da4da5e35b38647e926d79c740d5f2976cbcfa9850cb98c88d.png",
        contentType: "image/png",
        fileName: "fidgetboy-dark.png",
        height: 100,
        sha256:
          "da2485dbe74b86da4da5e35b38647e926d79c740d5f2976cbcfa9850cb98c88d",
        size: 5700,
        width: 432,
      },
      light: {
        cacheObjectPath:
          "imports/maker-logos/fidgetboy-light-abe7f415e261382cb04d76e9181b13b119991e27ca0660e5dffaeb8a651d4a14.png",
        contentType: "image/png",
        fileName: "fidgetboy-light.png",
        height: 100,
        sha256:
          "abe7f415e261382cb04d76e9181b13b119991e27ca0660e5dffaeb8a651d4a14",
        size: 5422,
        width: 432,
      },
    },
  },
  {
    slug: "full-throttle-originals",
    links: [],
    logo: {
      light: {
        cacheObjectPath:
          "imports/maker-logos/full-throttle-originals-light-6f741169ced0527b5bf1feb6697b10b5c91e011683523f56ab099c837aab538b.png",
        contentType: "image/png",
        fileName: "full-throttle-originals-light.png",
        height: 309,
        sha256:
          "6f741169ced0527b5bf1feb6697b10b5c91e011683523f56ab099c837aab538b",
        size: 24374,
        width: 307,
      },
    },
  },
];
