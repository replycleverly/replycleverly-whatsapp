# Changelog

## [0.2.109](https://github.com/ReplyCleverlyai/replycleverly-dashboard/compare/replycleverly-dashboard-v0.2.108...replycleverly-dashboard-v0.2.109) (2026-10-25)


### Continuous Integration

* **db:** add Cloud SQL migration runner, manual dispatch only ([0a5585a](https://github.com/ReplyCleverlyai/replycleverly-dashboard/commit/0a5585a9cb23f80b5b89390056a2fdf78d36cfd7))
* **db:** drop the legacy supabase_migrations history handling ([844a5a2](https://github.com/ReplyCleverlyai/replycleverly-dashboard/commit/844a5a228fa22ccdb9bb61b57b55c3be481c69ab))
* **db:** reach Cloud SQL through a Compute Engine SSH tunnel ([eeda417](https://github.com/ReplyCleverlyai/replycleverly-dashboard/commit/eeda417903eef427708572b12c08921cfa300675))

## [0.2.108](https://github.com/ReplyCleverlyai/replycleverly-dashboard/compare/replycleverly-dashboard-v0.2.107...replycleverly-dashboard-v0.2.108) (2026-10-24)


### Continuous Integration

* **file-indexing-events:** add deploy workflow ([3708b1e](https://github.com/ReplyCleverlyai/replycleverly-dashboard/commit/3708b1eb6246963a2c95e58d42c7d68a2be5b1a5))
* **file-indexing-events:** add deploy workflow ([5af8b9b](https://github.com/ReplyCleverlyai/replycleverly-dashboard/commit/5af8b9ba74eaf31dcb6f94218fdc4637e6abdc44))

## [0.2.107](https://github.com/ReplyCleverlyai/replycleverly-dashboard/compare/replycleverly-dashboard-v0.2.106...replycleverly-dashboard-v0.2.107) (2026-10-24)


### Continuous Integration

* **embedder:** push RC_API_KEY secret on deploy ([5cff2fa](https://github.com/ReplyCleverlyai/replycleverly-dashboard/commit/5cff2fa8a60363c58189e25cf997496219ea1e2f))
* **embedder:** push RC_API_KEY secret on deploy ([106e656](https://github.com/ReplyCleverlyai/replycleverly-dashboard/commit/106e65632402afe9347a057d905e5978879f1c86))

## [0.2.106](https://github.com/ReplyCleverlyai/replycleverly-dashboard/compare/replycleverly-dashboard-v0.2.105...replycleverly-dashboard-v0.2.106) (2026-10-23)


### Continuous Integration

* **deploy:** add a manual deploy workflow for the dashboard edge worker ([26646e5](https://github.com/ReplyCleverlyai/replycleverly-dashboard/commit/26646e565c02069981fe500324380cb5e907c6fe))

## [0.2.105](https://github.com/ReplyCleverlyai/replycleverly-dashboard/compare/replycleverly-dashboard-v0.2.104...replycleverly-dashboard-v0.2.105) (2026-10-23)


### Continuous Integration

* **deploy:** add manual Cloud Run deploy workflow for the dashboard ([928fbe3](https://github.com/ReplyCleverlyai/replycleverly-dashboard/commit/928fbe33136277ae8f28857f059338b2342de05f))
* **deploy:** drop the push trigger from the Cloud Run dashboard workflow ([7592a49](https://github.com/ReplyCleverlyai/replycleverly-dashboard/commit/7592a491f8db66c33c8dae5dd14071e3c2876f80))

## [0.2.104](https://github.com/ReplyCleverlyai/replycleverly-dashboard/compare/replycleverly-dashboard-v0.2.103...replycleverly-dashboard-v0.2.104) (2026-10-22)


### Features

* **billing:** make renewal grace attempts data-driven per org ([d123ddf](https://github.com/ReplyCleverlyai/replycleverly-dashboard/commit/d123ddf5ffc241f5d8c5c1242f51a3feb47ffdbf))
* **billing:** make renewal grace attempts data-driven per org ([cae4601](https://github.com/ReplyCleverlyai/replycleverly-dashboard/commit/cae4601c479aff513191b42dda9ebf6a6fd85e32))

## [0.2.103](https://github.com/ReplyCleverlyai/replycleverly-dashboard/compare/replycleverly-dashboard-v0.2.102...replycleverly-dashboard-v0.2.103) (2026-10-22)


### Features

* **channels:** add YouTube channel with comment polling ([4a4a5b6](https://github.com/ReplyCleverlyai/replycleverly-dashboard/commit/4a4a5b6b0ecdd4aafaa63a32547fbccde0b2c54c))


### Code Refactoring

* **channels:** drop NANGO_PROVIDER_CONFIG_* env override ([d96a5d6](https://github.com/ReplyCleverlyai/replycleverly-dashboard/commit/d96a5d69a32f5f284659525942c0b621ca727fd9))


### Documentation

* **channels:** drop NANGO_PROVIDER_CONFIG_YOUTUBE from docs ([a787c67](https://github.com/ReplyCleverlyai/replycleverly-dashboard/commit/a787c675b77b1dc3cc02a60182e58c073fe56f47))
* require a new branch for every commit ([b5f69d8](https://github.com/ReplyCleverlyai/replycleverly-dashboard/commit/b5f69d89f7aa5a433e6fa0a7cdd04d6df867ba3f))

## [0.2.102](https://github.com/ReplyCleverlyai/replycleverly-dashboard/compare/replycleverly-dashboard-v0.2.101...replycleverly-dashboard-v0.2.102) (2026-10-22)


### Features

* **integrations:** connect Twitter / X through Nango OAuth ([d2c2858](https://github.com/ReplyCleverlyai/replycleverly-dashboard/commit/d2c2858125960dc2346e4a85d266d13694e52baa))


### Bug Fixes

* **integrations:** connect Twitter / X via OAuth and guard unconfigured OAuth channels ([8e28520](https://github.com/ReplyCleverlyai/replycleverly-dashboard/commit/8e28520dcbbc719357884730552bac0d8dbfd422))
* **integrations:** fall back to contact support for unconfigured OAuth channels ([4dc3e67](https://github.com/ReplyCleverlyai/replycleverly-dashboard/commit/4dc3e67b8149aff219519b3900bde43117f7714b))

## [0.2.101](https://github.com/ReplyCleverlyai/replycleverly-dashboard/compare/replycleverly-dashboard-v0.2.100...replycleverly-dashboard-v0.2.101) (2026-10-21)


### Features

* **questionnaires:** server-side customers paging and search, shadcn dialogs and menu ([dba411a](https://github.com/ReplyCleverlyai/replycleverly-dashboard/commit/dba411a8f6a2b9fa8592dc91fe9f052739acad4f))
* **questionnaires:** shadcn date range picker with custom range on the report ([4f5b1ac](https://github.com/ReplyCleverlyai/replycleverly-dashboard/commit/4f5b1accd6f388f979dff0f51e32df46462a200b))
* **questionnaires:** use a toggle switch instead of the Turn on button ([dad2035](https://github.com/ReplyCleverlyai/replycleverly-dashboard/commit/dad20359850e65b5ad40dc0d3ba829f34dcc51ef))


### Bug Fixes

* **questionnaires:** always show the enable toggle and theme dialogs for dark mode ([5972b05](https://github.com/ReplyCleverlyai/replycleverly-dashboard/commit/5972b05941c49093d143ae34af7bd253d063fa2e))
* **questionnaires:** follow the dark theme in the builder and preview ([c709eaa](https://github.com/ReplyCleverlyai/replycleverly-dashboard/commit/c709eaa52c31828e8aac16622521124c3f4c9806))
* **questionnaires:** render report charts with the shadcn chart instead of SVG ([5ee3c80](https://github.com/ReplyCleverlyai/replycleverly-dashboard/commit/5ee3c8034a9ca2d0e228961b6967891a5438139e))
* **questionnaires:** subtle chart hover highlight and labelled tooltip ([1183e82](https://github.com/ReplyCleverlyai/replycleverly-dashboard/commit/1183e821920cc6315caebc33a75329ef16e0fe22))


### Code Refactoring

* **questionnaires:** use shadcn buttons, tabs, toggle groups and switches ([07c5ac6](https://github.com/ReplyCleverlyai/replycleverly-dashboard/commit/07c5ac63eb5334d01975bb557dd3ac5a380a71c9))

## [0.2.100](https://github.com/ReplyCleverlyai/replycleverly-dashboard/compare/replycleverly-dashboard-v0.2.99...replycleverly-dashboard-v0.2.100) (2026-10-21)


### Features

* **tickets:** add ticket creation on/off switches ([c9c7dcf](https://github.com/ReplyCleverlyai/replycleverly-dashboard/commit/c9c7dcf0334f9cf684a476b4dfa754cc15f93881))


### Bug Fixes

* **tickets:** call the creation gate from createSupportTicket ([7bb3bb8](https://github.com/ReplyCleverlyai/replycleverly-dashboard/commit/7bb3bb8cd29766514f9521512df639c6f20d0454))

## [0.2.99](https://github.com/ReplyCleverlyai/replycleverly-dashboard/compare/replycleverly-dashboard-v0.2.98...replycleverly-dashboard-v0.2.99) (2026-10-21)


### Features

* **conversations:** let agents hide the contact details panel ([95ab8a4](https://github.com/ReplyCleverlyai/replycleverly-dashboard/commit/95ab8a4cacfcba8ff22dee804fd234bfcc5408b6))
* **conversations:** lock the AI switch when the channel has AI off ([b0d3b7c](https://github.com/ReplyCleverlyai/replycleverly-dashboard/commit/b0d3b7c3558fde494e69df0e8adbb2709eff6c8a))

## [0.2.98](https://github.com/ReplyCleverlyai/replycleverly-dashboard/compare/replycleverly-dashboard-v0.2.97...replycleverly-dashboard-v0.2.98) (2026-10-21)


### Features

* **ai-agent:** remove PDF upload from CTA forms ([deb48fa](https://github.com/ReplyCleverlyai/replycleverly-dashboard/commit/deb48fa97a29c8a97e32a2eca7995ff26bc8e3ff))

## [0.2.97](https://github.com/ReplyCleverlyai/replycleverly-dashboard/compare/replycleverly-dashboard-v0.2.96...replycleverly-dashboard-v0.2.97) (2026-10-21)


### Bug Fixes

* **billing:** say "payment gateway" and show local time on payment st… ([b279cc7](https://github.com/ReplyCleverlyai/replycleverly-dashboard/commit/b279cc7e04c6e51c51a4ae1b16dec78bad4141c6))

## [0.2.96](https://github.com/ReplyCleverlyai/replycleverly-dashboard/compare/replycleverly-dashboard-v0.2.95...replycleverly-dashboard-v0.2.96) (2026-10-21)


### Features

* **wrangler:** add CLOUD_RUN_URL variable for deployment configuration ([b6166b8](https://github.com/ReplyCleverlyai/replycleverly-dashboard/commit/b6166b83cb0f7570b593d5f0dba81955a86380b4))
* **wrangler:** add CLOUD_RUN_URL variable for deployment configuration ([f7a34ca](https://github.com/ReplyCleverlyai/replycleverly-dashboard/commit/f7a34ca93de9b3fabf8e386abefbd0d1d2a923a4))


### Bug Fixes

* **integrations:** manage channels by how each team was onboarded ([644190b](https://github.com/ReplyCleverlyai/replycleverly-dashboard/commit/644190b32d0b2fe711a516f5c35732f91cb614b9))

## [0.2.95](https://github.com/ReplyCleverlyai/replycleverly-dashboard/compare/replycleverly-dashboard-v0.2.94...replycleverly-dashboard-v0.2.95) (2026-10-21)


### Features

* **business:** edit team details in a side panel and copy team ID ([5effe40](https://github.com/ReplyCleverlyai/replycleverly-dashboard/commit/5effe406988100162b9a3ba23e15dbf9dc662086))
* **business:** edit team details in a side panel and copy team ID ([6ee607d](https://github.com/ReplyCleverlyai/replycleverly-dashboard/commit/6ee607d8bd32f7e6b65d238323861aa1536e4f4a))

## [0.2.94](https://github.com/ReplyCleverlyai/replycleverly-dashboard/compare/replycleverly-dashboard-v0.2.93...replycleverly-dashboard-v0.2.94) (2026-10-21)


### Features

* **email-sender:** accept optional attachments on /send ([4f62257](https://github.com/ReplyCleverlyai/replycleverly-dashboard/commit/4f62257baf17dcd915fac219f01893ef0a8247f0))
* **email-sender:** add logging scripts for QA and production environments ([1643e92](https://github.com/ReplyCleverlyai/replycleverly-dashboard/commit/1643e925048b5f37b1013e325f8da58c7ae24182))


### Bug Fixes

* **email-sender:** send attachments as decoded bytes and default the sender to mail.replycleverly.xyz ([a281fbd](https://github.com/ReplyCleverlyai/replycleverly-dashboard/commit/a281fbd9979def061a8e93bc25e1a6284b953eaf))
* **email-sender:** update sender email address and allow override via FROM_EMAIL variable ([a74ec9c](https://github.com/ReplyCleverlyai/replycleverly-dashboard/commit/a74ec9c5865ab6672d7f058cf6cf072286b3b268))

## [0.2.93](https://github.com/ReplyCleverlyai/replycleverly-dashboard/compare/replycleverly-dashboard-v0.2.92...replycleverly-dashboard-v0.2.93) (2026-10-21)


### Features

* **billing:** accept the website's plan and coupon hand-off ([7a8f7bf](https://github.com/ReplyCleverlyai/replycleverly-dashboard/commit/7a8f7bf01a298391acf0d9bf11df2aba58bd6855))
* **billing:** explain why a carried-over coupon wasn't applied ([be7e1e1](https://github.com/ReplyCleverlyai/replycleverly-dashboard/commit/be7e1e104f2f59045fef80a6867ece934bf4d2eb))

## [0.2.92](https://github.com/ReplyCleverlyai/replycleverly-dashboard/compare/replycleverly-dashboard-v0.2.91...replycleverly-dashboard-v0.2.92) (2026-10-20)


### Bug Fixes

* **seo:** replace starter-kit social preview images with ReplyCleverl… ([3e2f8a0](https://github.com/ReplyCleverlyai/replycleverly-dashboard/commit/3e2f8a00584b842faa24b4de35938845179cb7e3))
* **seo:** replace starter-kit social preview images with ReplyCleverly branding ([cf42a0d](https://github.com/ReplyCleverlyai/replycleverly-dashboard/commit/cf42a0db1f41392538eca6c006fd024525650f51))

## [0.2.91](https://github.com/ReplyCleverlyai/replycleverly-dashboard/compare/replycleverly-dashboard-v0.2.90...replycleverly-dashboard-v0.2.91) (2026-10-20)


### Features

* **nav:** add Help Center as the last Settings entry ([93086a0](https://github.com/ReplyCleverlyai/replycleverly-dashboard/commit/93086a0082c79048bf791ab6167e3554188420aa))


### Bug Fixes

* **nav:** align sidebar logo divider with the top navbar ([e65ef29](https://github.com/ReplyCleverlyai/replycleverly-dashboard/commit/e65ef295a3ec2449be424ff592a9705e5f8ac85c))

## [0.2.90](https://github.com/ReplyCleverlyai/replycleverly-dashboard/compare/replycleverly-dashboard-v0.2.89...replycleverly-dashboard-v0.2.90) (2026-10-20)


### Code Refactoring

* **nav:** reorder sidebar menu and drop Help Center link ([2333b79](https://github.com/ReplyCleverlyai/replycleverly-dashboard/commit/2333b792c5fbd00639c3ee8d86473ef7be0e3144))

## [0.2.89](https://github.com/ReplyCleverlyai/replycleverly-dashboard/compare/replycleverly-dashboard-v0.2.88...replycleverly-dashboard-v0.2.89) (2026-10-20)


### Features

* **tokenization:** add schema groundwork for enterprise data tokeniz… ([d4b10e0](https://github.com/ReplyCleverlyai/replycleverly-dashboard/commit/d4b10e0930c59d6b842bb22f7723af34c063326d))
* **tokenization:** add schema groundwork for enterprise data tokenization ([8cc78b9](https://github.com/ReplyCleverlyai/replycleverly-dashboard/commit/8cc78b9e7dd051d5f26f694202952c8321ebd5b3))

## [0.2.88](https://github.com/ReplyCleverlyai/replycleverly-dashboard/compare/replycleverly-dashboard-v0.2.87...replycleverly-dashboard-v0.2.88) (2026-10-20)


### Bug Fixes

* **ai-agent:** start each wizard step at the top of the page ([0a9e6ea](https://github.com/ReplyCleverlyai/replycleverly-dashboard/commit/0a9e6ea0f5885b63c71c12e8ebfcb8e250f31572))

## [0.2.87](https://github.com/ReplyCleverlyai/replycleverly-dashboard/compare/replycleverly-dashboard-v0.2.86...replycleverly-dashboard-v0.2.87) (2026-10-20)


### Features

* **ai-agent:** offer Create Widget in Deployment when a team has no … ([2f53d5d](https://github.com/ReplyCleverlyai/replycleverly-dashboard/commit/2f53d5d08ebb6d50a49043fbeff3255b445afa4b))
* **ai-agent:** offer Create Widget in Deployment when a team has no widget ([d9a39d9](https://github.com/ReplyCleverlyai/replycleverly-dashboard/commit/d9a39d9d0bf2025f148fdd1ad1e1febed6cee5e9))

## [0.2.86](https://github.com/ReplyCleverlyai/replycleverly-dashboard/compare/replycleverly-dashboard-v0.2.85...replycleverly-dashboard-v0.2.86) (2026-10-20)


### Bug Fixes

* **whatsapp:** ask for the mobile number when creating the GetGabs account ([83e6cde](https://github.com/ReplyCleverlyai/replycleverly-dashboard/commit/83e6cdeb1b70dae265e560630305b07b4817a9e8))
* **whatsapp:** log the GetGabs status and reply when self-serve setup fails ([79f23d5](https://github.com/ReplyCleverlyai/replycleverly-dashboard/commit/79f23d5df0b8200d2c605e54b53ca4ffcdf08882))
* **whatsapp:** tidy the mobile fields in the self-serve connect step ([7b057cf](https://github.com/ReplyCleverlyai/replycleverly-dashboard/commit/7b057cf2a4b5c6152df1ecad81ff612701900b48))

## [0.2.85](https://github.com/ReplyCleverlyai/replycleverly-dashboard/compare/replycleverly-dashboard-v0.2.84...replycleverly-dashboard-v0.2.85) (2026-10-20)


### Features

* **widget-worker:** always allow the ReplyCleverly app hosts ([d6aca66](https://github.com/ReplyCleverlyai/replycleverly-dashboard/commit/d6aca66be300c8eab40a6ef25a3bb3a24d89e7be))
* **widget-worker:** always allow the ReplyCleverly app hosts ([486d95b](https://github.com/ReplyCleverlyai/replycleverly-dashboard/commit/486d95bd2977c316d4127e8eb971d8e6db75d4ab))

## [0.2.84](https://github.com/ReplyCleverlyai/replycleverly-dashboard/compare/replycleverly-dashboard-v0.2.83...replycleverly-dashboard-v0.2.84) (2026-10-20)


### Features

* **knowledge:** optional offer dates and PDF tile beside the image ([7bab180](https://github.com/ReplyCleverlyai/replycleverly-dashboard/commit/7bab1802df56dc6bb23e87a9d79c3650fc71a73e))
* **knowledge:** optional offer name and date prefill for PDF offers ([373631c](https://github.com/ReplyCleverlyai/replycleverly-dashboard/commit/373631cec5a7bd632dcb76cf4443f614b4e15d2d))


### Bug Fixes

* **knowledge:** stack offer fields and fix mobile date overflow ([1a1afe3](https://github.com/ReplyCleverlyai/replycleverly-dashboard/commit/1a1afe3bf63675b4f74de9c33df3495ba3102d75))
* **knowledge:** stack offer panel field pairs on small screens ([019d790](https://github.com/ReplyCleverlyai/replycleverly-dashboard/commit/019d790d0562b4fe07650e429ad76627f6608fa8))
* **knowledge:** stack offer start and end date fields ([45d8979](https://github.com/ReplyCleverlyai/replycleverly-dashboard/commit/45d8979c8ea30dd6525bc86504dcd286d1f881b2))

## [0.2.83](https://github.com/ReplyCleverlyai/replycleverly-dashboard/compare/replycleverly-dashboard-v0.2.82...replycleverly-dashboard-v0.2.83) (2026-10-20)


### Performance Improvements

* **ai-agent:** batch on-open reads into one request ([f195ca2](https://github.com/ReplyCleverlyai/replycleverly-dashboard/commit/f195ca23fee747f621c90da8406e88ea0e2a8f80))

## [0.2.82](https://github.com/ReplyCleverlyai/replycleverly-dashboard/compare/replycleverly-dashboard-v0.2.81...replycleverly-dashboard-v0.2.82) (2026-10-19)


### Features

* **questionnaires:** gate questionnaires behind the Scale plan ([0ea1874](https://github.com/ReplyCleverlyai/replycleverly-dashboard/commit/0ea1874eb2b5a6836d5e7a4e82dfcde16def8f59))
* **questionnaires:** match the approved design and make sections optional ([df6ae26](https://github.com/ReplyCleverlyai/replycleverly-dashboard/commit/df6ae26654bda85d3188fa06c4af614f6ab84520))
* **questionnaires:** new builder with sections, report, customers and sharing ([883469b](https://github.com/ReplyCleverlyai/replycleverly-dashboard/commit/883469b60f50a2bd79356d0e1b6679efbaa02e6f))
* **questionnaires:** public form with look, pages and new question types ([74f1cb2](https://github.com/ReplyCleverlyai/replycleverly-dashboard/commit/74f1cb24d255e079bb1b1dd8688cb308f7b6eb53))
* **questionnaires:** sections, new question types, headline scores and settings model ([4a4dc04](https://github.com/ReplyCleverlyai/replycleverly-dashboard/commit/4a4dc0488bc8db6a50d4ffd14b43303300fef0c3))
* **questionnaires:** simpler automatic sending and no toggle when already on ([7e868f1](https://github.com/ReplyCleverlyai/replycleverly-dashboard/commit/7e868f1c76c5b1cfc77b6d7022c82a8b24f21eec))
* **questionnaires:** templates, cards with a menu, and filters on the list page ([b3eeab6](https://github.com/ReplyCleverlyai/replycleverly-dashboard/commit/b3eeab691c56b80d64eb6ab16d0db853c457900e))


### Bug Fixes

* **questionnaires:** centre the score gauge in its card ([c7f69f4](https://github.com/ReplyCleverlyai/replycleverly-dashboard/commit/c7f69f4c18806569c3e41eee65120fde9669da8b))
* **questionnaires:** finish the report design and fix the gauge labels ([3466d16](https://github.com/ReplyCleverlyai/replycleverly-dashboard/commit/3466d166cec6af61c2fdd1953ee1de3f5eb54267))
* **questionnaires:** make the card menu open ([97fcde6](https://github.com/ReplyCleverlyai/replycleverly-dashboard/commit/97fcde62c2fd334e87d09f077020e5715d2baf5d))
* **questionnaires:** only show the progress bar on multi-page forms ([6433fa6](https://github.com/ReplyCleverlyai/replycleverly-dashboard/commit/6433fa641ba5800dbfd0e542332113610adb5ab3))
* **questionnaires:** remove the logo upload from the Look tab ([ddae1bc](https://github.com/ReplyCleverlyai/replycleverly-dashboard/commit/ddae1bc9900370a8565a635ba1108004f6d127fa))
* **questionnaires:** restore spacing on the list page ([6e51a01](https://github.com/ReplyCleverlyai/replycleverly-dashboard/commit/6e51a0104995d12b8e707dacbc9a255ae0ef71ab))
* **questionnaires:** show one Add new question row on an empty form ([c6a4756](https://github.com/ReplyCleverlyai/replycleverly-dashboard/commit/c6a47565542fc5d77fef53bb4c4605e68bc10906))
* **questionnaires:** stop the preview crashing on a form with no questions ([d5a1bec](https://github.com/ReplyCleverlyai/replycleverly-dashboard/commit/d5a1bec8a7c5f07e41b8df75de6229c98da58cfa))
* **questionnaires:** stop the top value being cut off on the trend chart ([2b7eeb8](https://github.com/ReplyCleverlyai/replycleverly-dashboard/commit/2b7eeb8a5cf3eaf1da9b18dc8c3bc17e57738131))

## [0.2.81](https://github.com/ReplyCleverlyai/replycleverly-dashboard/compare/replycleverly-dashboard-v0.2.80...replycleverly-dashboard-v0.2.81) (2026-10-18)


### Features

* **whatsapp:** derive GetGabs signup details from session and team ([0f73069](https://github.com/ReplyCleverlyai/replycleverly-dashboard/commit/0f73069420109504ac6cc546ed9467ecd465c61b))
* **whatsapp:** derive GetGabs signup details from session and team ([96751fb](https://github.com/ReplyCleverlyai/replycleverly-dashboard/commit/96751fb6765671159aa958ebba5673ad840fc143))

## [0.2.80](https://github.com/ReplyCleverlyai/replycleverly-dashboard/compare/replycleverly-dashboard-v0.2.79...replycleverly-dashboard-v0.2.80) (2026-10-18)


### Features

* **knowledge:** read upload size and type limits from app_config ([a995fb7](https://github.com/ReplyCleverlyai/replycleverly-dashboard/commit/a995fb7b69fd15a43cac304134129d28f5b746ad))
* **wrangler:** add custom domain routes for embedder in staging and production environments ([47a5ff8](https://github.com/ReplyCleverlyai/replycleverly-dashboard/commit/47a5ff8d05d2b43380b3a97dbb4d3fe7e6867a08))

## [0.2.79](https://github.com/ReplyCleverlyai/replycleverly-dashboard/compare/replycleverly-dashboard-v0.2.78...replycleverly-dashboard-v0.2.79) (2026-10-18)


### Bug Fixes

* **forms:** restore Link import for navigation functionality in sign-up and update password forms ([ee0659a](https://github.com/ReplyCleverlyai/replycleverly-dashboard/commit/ee0659ae351e758ea9ebc920a73c61b92cfc3f2e))

## [0.2.78](https://github.com/ReplyCleverlyai/replycleverly-dashboard/compare/replycleverly-dashboard-v0.2.77...replycleverly-dashboard-v0.2.78) (2026-10-17)


### Bug Fixes

* **login-form:** restore Link import for navigation functionality ([b81c4be](https://github.com/ReplyCleverlyai/replycleverly-dashboard/commit/b81c4be9b31504f0b302930f47bc32078430a3fc))
* **login-form:** restore Link import for navigation functionality ([4d18685](https://github.com/ReplyCleverlyai/replycleverly-dashboard/commit/4d18685c55fda71357549c99b369ff880a52eff3))

## [0.2.77](https://github.com/replycleverly/replycleverly-dashboard/compare/replycleverly-dashboard-v0.2.76...replycleverly-dashboard-v0.2.77) (2026-10-17)


### Features

* **integrations:** drive auth modes from the database ([9969338](https://github.com/replycleverly/replycleverly-dashboard/commit/996933842530fdb4b7a0266e73485dfd6de2a94b))
* **whatsapp:** customer-driven GetGabs onboarding ([813dc57](https://github.com/replycleverly/replycleverly-dashboard/commit/813dc575f8ff038d61d99cde631187189c8d267e))
* **worker:** authorise GetGabs webhooks by source IP only ([cc502e0](https://github.com/replycleverly/replycleverly-dashboard/commit/cc502e0963cb7655598cda46d2659f2e81c4a793))

## [0.2.76](https://github.com/replycleverly/replycleverly-dashboard/compare/replycleverly-dashboard-v0.2.75...replycleverly-dashboard-v0.2.76) (2026-10-16)


### Features

* **billing:** highlight the plan offered to the organization ([f968327](https://github.com/replycleverly/replycleverly-dashboard/commit/f968327dd885db470aa3e395d23e4c050bd15e23))
* **billing:** make plan checkout data-driven with per-org plan offers ([eb294cf](https://github.com/replycleverly/replycleverly-dashboard/commit/eb294cf6f7b19e67d54e669b54ab0dcb1866d3e6))
* **billing:** record request context on plan offers ([bfaf517](https://github.com/replycleverly/replycleverly-dashboard/commit/bfaf517afc2aaa3b9d657e712c2100f29d247ffb))

## [0.2.75](https://github.com/replycleverly/replycleverly-dashboard/compare/replycleverly-dashboard-v0.2.74...replycleverly-dashboard-v0.2.75) (2026-10-16)


### Features

* **channels:** enforce the channel plan gate on the server ([6a08a61](https://github.com/replycleverly/replycleverly-dashboard/commit/6a08a616adff1e0db1768ab0338b5977fc52eab2))
* **widget-worker:** enforce the channel plan gate in channel lookups ([a8d23e4](https://github.com/replycleverly/replycleverly-dashboard/commit/a8d23e4a282985cee7ed57b977cf9751e8faf040))

## [0.2.74](https://github.com/replycleverly/replycleverly-dashboard/compare/replycleverly-dashboard-v0.2.73...replycleverly-dashboard-v0.2.74) (2026-10-16)


### Features

* **booking:** gate booking behind the smartBooking plan entitlement ([9d632f0](https://github.com/replycleverly/replycleverly-dashboard/commit/9d632f0b1ea0a20db684abf6cf42e48876855c16))
* **booking:** gate booking behind the smartBooking plan entitlement ([79c7f30](https://github.com/replycleverly/replycleverly-dashboard/commit/79c7f3021187b432369f2bcb32dbabaf8c6c9502))
* **booking:** gate booking setup behind the plan too ([2dd313b](https://github.com/replycleverly/replycleverly-dashboard/commit/2dd313b2d85da0e91072ed2f8201fabff51919a2))


### Bug Fixes

* **booking:** highlight the plan banner and fix its broken wrapping ([4eb602c](https://github.com/replycleverly/replycleverly-dashboard/commit/4eb602c3eeb9b0b72ece2389835235aefa1bd8ae))

## [0.2.73](https://github.com/replycleverly/replycleverly-dashboard/compare/replycleverly-dashboard-v0.2.72...replycleverly-dashboard-v0.2.73) (2026-10-16)


### Features

* **integrations:** gate API keys and external API connections by plan ([8cdd993](https://github.com/replycleverly/replycleverly-dashboard/commit/8cdd993da31f4d50ab05ba12fcf2ecc921fde725))
* **integrations:** gate API keys and external API connections by plan ([ff87716](https://github.com/replycleverly/replycleverly-dashboard/commit/ff87716c279c321c86fcc4e74586b7b552d2e020))

## [0.2.72](https://github.com/replycleverly/replycleverly-dashboard/compare/replycleverly-dashboard-v0.2.71...replycleverly-dashboard-v0.2.72) (2026-10-16)


### Features

* **plans:** make plan entitlements fully data-driven ([1ddcbc7](https://github.com/replycleverly/replycleverly-dashboard/commit/1ddcbc752f7ac70f52312b66b5ed73ffa87b6aff))
* **webhooks:** gate webhooks behind the webhooks plan entitlement ([30b4819](https://github.com/replycleverly/replycleverly-dashboard/commit/30b481920ad55e3d2dce4773a48fb6738822f4fd))

## [0.2.71](https://github.com/replycleverly/replycleverly-dashboard/compare/replycleverly-dashboard-v0.2.70...replycleverly-dashboard-v0.2.71) (2026-10-16)


### Features

* **integrations:** show coming soon review platforms ([209fb6f](https://github.com/replycleverly/replycleverly-dashboard/commit/209fb6f2e91d2789b890fa339ff5bd25af22480d))
* **integrations:** show coming soon review platforms ([df8c8a9](https://github.com/replycleverly/replycleverly-dashboard/commit/df8c8a946b183b56f8b988bfd0d20aa60b4fbf15))


### Bug Fixes

* **integrations:** show coming soon on custom review card ([cced2a7](https://github.com/replycleverly/replycleverly-dashboard/commit/cced2a72e2f33b53b38d0a11635d57add2bfcf51))

## [0.2.70](https://github.com/replycleverly/replycleverly-dashboard/compare/replycleverly-dashboard-v0.2.69...replycleverly-dashboard-v0.2.70) (2026-10-15)


### Features

* **billing:** enlarge add-on and plan tiles ([118497c](https://github.com/replycleverly/replycleverly-dashboard/commit/118497cdc480553c4861aec4f9ef2ee707525a4e))
* **billing:** enlarge add-on and plan tiles ([7f96810](https://github.com/replycleverly/replycleverly-dashboard/commit/7f96810f7dfb2d9f2da1be3d490001e6dfa15f06))

## [0.2.69](https://github.com/replycleverly/replycleverly-dashboard/compare/replycleverly-dashboard-v0.2.68...replycleverly-dashboard-v0.2.69) (2026-10-15)


### Bug Fixes

* **billing:** accept coupons on plan checkout only ([8429d6b](https://github.com/replycleverly/replycleverly-dashboard/commit/8429d6bdb762ce0c82f489f953cd3bca99a15ba3))
* **billing:** accept coupons on plan checkout only ([49f5bef](https://github.com/replycleverly/replycleverly-dashboard/commit/49f5bef5a2c98b5c022c087b6efab6a2a0440816))

## [0.2.68](https://github.com/replycleverly/replycleverly-dashboard/compare/replycleverly-dashboard-v0.2.67...replycleverly-dashboard-v0.2.68) (2026-10-15)


### Bug Fixes

* **billing:** make add-on cancel buttons readable on hover ([f40e125](https://github.com/replycleverly/replycleverly-dashboard/commit/f40e125fb9aad6a5df653fc29d8400427db5e8c0))
* **billing:** move Cancel booster to the booster heading row ([7129159](https://github.com/replycleverly/replycleverly-dashboard/commit/71291594da85ae50b04a239eb742eb227ef1231c))
* **whitelabel:** unlock branding for orgs that bought the add-on ([faf1257](https://github.com/replycleverly/replycleverly-dashboard/commit/faf1257abad97be71b822ac3b3b75dc5553b9fcd))

## [0.2.67](https://github.com/replycleverly/replycleverly-dashboard/compare/replycleverly-dashboard-v0.2.66...replycleverly-dashboard-v0.2.67) (2026-10-15)


### Bug Fixes

* **conversations:** stop list rows overflowing the resizable pane ([d0f5c66](https://github.com/replycleverly/replycleverly-dashboard/commit/d0f5c66de127a93bf562ba775f84c8b8d8d6c9ab))
* **nav:** keep Bookings active in AI Setup ([96b588e](https://github.com/replycleverly/replycleverly-dashboard/commit/96b588e5ed657e446d5cb142e4ea4b16156faaee))
* **nav:** move Bookings setup below AI Agent ([537da5e](https://github.com/replycleverly/replycleverly-dashboard/commit/537da5e81ab4efb7b78ea6956e4c8076547644e1))
* **nav:** move Bookings setup into AI Setup ([51cb476](https://github.com/replycleverly/replycleverly-dashboard/commit/51cb476f0a454329ccae2b8411c3164d8135b14e))

## [0.2.66](https://github.com/replycleverly/replycleverly-dashboard/compare/replycleverly-dashboard-v0.2.65...replycleverly-dashboard-v0.2.66) (2026-10-14)


### Features

* **billing:** attach invoice PDF to receipt email ([fa827bf](https://github.com/replycleverly/replycleverly-dashboard/commit/fa827bfe7e99c884432c4b17da485615f82a451a))
* **billing:** attach invoice PDF to receipt email ([f2d11f3](https://github.com/replycleverly/replycleverly-dashboard/commit/f2d11f3e30796354cbc3c5dd0f59116df730907b))

## [0.2.65](https://github.com/replycleverly/replycleverly-dashboard/compare/replycleverly-dashboard-v0.2.64...replycleverly-dashboard-v0.2.65) (2026-10-14)


### Bug Fixes

* **ai-agent:** stop knowledge base tabs overflowing their card ([7f67d59](https://github.com/replycleverly/replycleverly-dashboard/commit/7f67d59f32751445fd0793c98b62cb0594c1ed23))

## [0.2.64](https://github.com/replycleverly/replycleverly-dashboard/compare/replycleverly-dashboard-v0.2.63...replycleverly-dashboard-v0.2.64) (2026-10-14)


### Features

* **webhooks:** harden outbound customer webhooks, add delivery log and docs ([888951c](https://github.com/replycleverly/replycleverly-dashboard/commit/888951c944d7630196eedbe22f2f385432dd8d4a))


### Bug Fixes

* **reports:** qualify conversations.id in the unlabeled-count subquery ([d140d3a](https://github.com/replycleverly/replycleverly-dashboard/commit/d140d3a898cc662afd46676640d37943ca7cd2ef))

## [0.2.63](https://github.com/replycleverly/replycleverly-dashboard/compare/replycleverly-dashboard-v0.2.62...replycleverly-dashboard-v0.2.63) (2026-10-13)


### Features

* **widget-websocket:** relay Meta IG/FB/Threads webhooks to production ([3c291fb](https://github.com/replycleverly/replycleverly-dashboard/commit/3c291fbafbb6c322a90f23a520dfc887f1ea9828))
* **widget-websocket:** relay Meta IG/FB/Threads webhooks to production ([482549d](https://github.com/replycleverly/replycleverly-dashboard/commit/482549d05c9f7e9ade285de42b92cd2f15c0731b))

## [0.2.62](https://github.com/replycleverly/replycleverly-dashboard/compare/replycleverly-dashboard-v0.2.61...replycleverly-dashboard-v0.2.62) (2026-10-13)


### Features

* **integrations:** configurable external API operations with AI actions ([4d70d2a](https://github.com/replycleverly/replycleverly-dashboard/commit/4d70d2a4fa7a4507b736b02a7a5c23183e6043d8))
* **integrations:** configurable external API operations with AI actions ([1a1d7fa](https://github.com/replycleverly/replycleverly-dashboard/commit/1a1d7fa730b435b99b87105c2b6d6f33212565b4))


### Bug Fixes

* **integrations:** read external API responses up to 2 MB ([0821235](https://github.com/replycleverly/replycleverly-dashboard/commit/0821235d479e34a1d325883c570fd1472a9b8f75))
* **integrations:** read external API responses up to 2 MB ([007cb65](https://github.com/replycleverly/replycleverly-dashboard/commit/007cb65365de3abf571adcc5ba3e15fd14e2b428))

## [0.2.61](https://github.com/replycleverly/replycleverly-dashboard/compare/replycleverly-dashboard-v0.2.60...replycleverly-dashboard-v0.2.61) (2026-10-13)


### Features

* **questionnaires:** add questionnaires with personal links and auto-send ([d358a1e](https://github.com/replycleverly/replycleverly-dashboard/commit/d358a1e133e1e1c64198be71fc527ce55eb843a0))
* **questionnaires:** add questionnaires with personal links and auto… ([6551e26](https://github.com/replycleverly/replycleverly-dashboard/commit/6551e269ebe769f1ebeb8f540eebc37e6c52eb30))

## [0.2.60](https://github.com/replycleverly/replycleverly-dashboard/compare/replycleverly-dashboard-v0.2.59...replycleverly-dashboard-v0.2.60) (2026-10-13)


### Bug Fixes

* **conversations:** set minimum widths on resizable chat panels ([34afbcf](https://github.com/replycleverly/replycleverly-dashboard/commit/34afbcf6b687643435b3d907fc22e20936f46e7d))
* **conversations:** set minimum widths on resizable chat panels ([85b83b0](https://github.com/replycleverly/replycleverly-dashboard/commit/85b83b0abfb055aad207380b1e2ade400d28338e))

## [0.2.59](https://github.com/replycleverly/replycleverly-dashboard/compare/replycleverly-dashboard-v0.2.58...replycleverly-dashboard-v0.2.59) (2026-10-13)


### Bug Fixes

* **ai:** no em dashes in dashboard-side AI replies ([28b733a](https://github.com/replycleverly/replycleverly-dashboard/commit/28b733a3ca220ead1648713d6997e04dfe939510))
* **conversations:** remove duplicate Create ticket button from chat h… ([932da60](https://github.com/replycleverly/replycleverly-dashboard/commit/932da60f3f44ef9676c770760116f716ece977b8))
* **conversations:** remove duplicate Create ticket button from chat header ([276212e](https://github.com/replycleverly/replycleverly-dashboard/commit/276212ed3c26a652796736f7c6f692c857aadba1))
* **widget-ws:** no em dashes in replies, ask why before filing an agent-request ticket ([0144261](https://github.com/replycleverly/replycleverly-dashboard/commit/014426191212670b3debe5afa931331edce9fac4))

## [0.2.58](https://github.com/replycleverly/replycleverly-dashboard/compare/replycleverly-dashboard-v0.2.57...replycleverly-dashboard-v0.2.58) (2026-10-13)


### Features

* **conversations:** create a ticket from the chat contact panel ([f206690](https://github.com/replycleverly/replycleverly-dashboard/commit/f206690171a21ea72003a94753fc9bf26eef7397))
* **conversations:** tidy chat header and open new ticket in a side panel ([d3bfe62](https://github.com/replycleverly/replycleverly-dashboard/commit/d3bfe6252b41f3eb4d1989700594761440222eb2))
* **reports:** add channel filter to CSAT report ([1d3a3fe](https://github.com/replycleverly/replycleverly-dashboard/commit/1d3a3fe2cf2bc14bb302af47e2fc5a287399e3ec))
* **reports:** add channel trend line chart to CSAT report ([868015c](https://github.com/replycleverly/replycleverly-dashboard/commit/868015cc528b881e085646b710e84fd07e4639cb))
* **reports:** show CSAT ratings by channel ([f1b0876](https://github.com/replycleverly/replycleverly-dashboard/commit/f1b08767f350fc9de267fdbfc434e7db87742bd7))
* **widget-websocket:** log why a GetGabs webhook was ignored ([dd3c195](https://github.com/replycleverly/replycleverly-dashboard/commit/dd3c195052b398320dd9fe3982300b98ebb8d553))


### Bug Fixes

* **conversations:** follow a claimed chat to My Messages ([863f09b](https://github.com/replycleverly/replycleverly-dashboard/commit/863f09b3ed82e84842a820bfd28476bcf62990e4))
* **conversations:** follow a claimed chat to My Messages ([7354c3e](https://github.com/replycleverly/replycleverly-dashboard/commit/7354c3e65747739457bc0a25900d322c3bf7d919))
* **widget-websocket:** accept inbound GetGabs messages that carry a status ([eb13bc5](https://github.com/replycleverly/replycleverly-dashboard/commit/eb13bc55c35a0c8b3a156de8b5788cdf4f581f5a))
* **widget-websocket:** send GetGabs replies in the documented request shape ([3cacfd5](https://github.com/replycleverly/replycleverly-dashboard/commit/3cacfd51c295ae741cd257cf026d580ba49f6408))


### Code Refactoring

* **reports:** render CSAT channel trend as a bar chart ([c05b48b](https://github.com/replycleverly/replycleverly-dashboard/commit/c05b48beb2174667e1a00f9a685bbe85f8075df5))

## [0.2.57](https://github.com/replycleverly/replycleverly-dashboard/compare/replycleverly-dashboard-v0.2.56...replycleverly-dashboard-v0.2.57) (2026-10-12)


### Features

* **channels:** allow disconnected event in channel_connection_events ([1a2a07b](https://github.com/replycleverly/replycleverly-dashboard/commit/1a2a07b66d023fa93d617c469de251fbeda305fa))
* **channels:** read WhatsApp onboarding recipients from app_config ([d3dde7e](https://github.com/replycleverly/replycleverly-dashboard/commit/d3dde7ecc80f86bca2e3137dde725e5301fd943f))
* **whatsapp:** staff-run onboarding with a provider boundary ([dbbed96](https://github.com/replycleverly/replycleverly-dashboard/commit/dbbed964619075b8d9039aa27fe711ccef1a09dc))


### Bug Fixes

* **whatsapp:** serve the GetGabs webhook at the per-business full path ([69eb18a](https://github.com/replycleverly/replycleverly-dashboard/commit/69eb18a8df8836acf0b037579f5390717852d081))

## [0.2.56](https://github.com/replycleverly/replycleverly-dashboard/compare/replycleverly-dashboard-v0.2.55...replycleverly-dashboard-v0.2.56) (2026-10-07)


### Features

* **comments:** claim-free manual comment workflow with idempotent in… ([03ffe95](https://github.com/replycleverly/replycleverly-dashboard/commit/03ffe950a69b399e6febd5a61ac92f8d94f0c686))
* **comments:** claim-free manual comment workflow with idempotent ingest ([187cd3f](https://github.com/replycleverly/replycleverly-dashboard/commit/187cd3f9653ca1bcd336e54f62629bdf3c11e423))
* **comments:** name the Comments view and drop snooze from its filter ([c0a5bd8](https://github.com/replycleverly/replycleverly-dashboard/commit/c0a5bd8a3f5fdf43118d0ed20d3f24f17fa62439))
* **comments:** name the Comments view and drop snooze from its filter ([26beb89](https://github.com/replycleverly/replycleverly-dashboard/commit/26beb89c1f361e083c9e8606e0621e0bfb890871))


### Bug Fixes

* **auth:** make invite activation link work via token_hash ([6e3f093](https://github.com/replycleverly/replycleverly-dashboard/commit/6e3f093882993a4cf41c0937e5c04b2cf3ed2c67))
* **auth:** make invite activation link work via token_hash ([43bbae6](https://github.com/replycleverly/replycleverly-dashboard/commit/43bbae683f0e1300b053459c4d27dd3a5690d2d4))

## [0.2.55](https://github.com/replycleverly/replycleverly-dashboard/compare/replycleverly-dashboard-v0.2.54...replycleverly-dashboard-v0.2.55) (2026-10-06)


### Features

* **conversations:** add conversations.thread_ref and index open threads on it ([dcf91e4](https://github.com/replycleverly/replycleverly-dashboard/commit/dcf91e442bd1c1fbbdb217896b39be867c8ad984))


### Bug Fixes

* **conversations:** unique index for one open conversation per channel thread ([2a554ea](https://github.com/replycleverly/replycleverly-dashboard/commit/2a554ea354647b81336f448f8a35b350d821c3d5))
* **widget-websocket:** stop duplicate conversations from redelivered webhooks ([a444467](https://github.com/replycleverly/replycleverly-dashboard/commit/a444467600d652a620f1056e5d293349459a2126))

## [0.2.54](https://github.com/replycleverly/replycleverly-dashboard/compare/replycleverly-dashboard-v0.2.53...replycleverly-dashboard-v0.2.54) (2026-10-06)


### Features

* **ai-agent:** lock the comment AI toggle off (manual comments only) ([41481d1](https://github.com/replycleverly/replycleverly-dashboard/commit/41481d14dcc329f3fa151b5b32ea4160b9b91f17))
* **ai-agent:** per-channel AI toggle for social comments ([3a4c5ef](https://github.com/replycleverly/replycleverly-dashboard/commit/3a4c5ef70b51b6913a91934237ab1621cae83560))
* **conversations:** add Comments & Stories view and turn AI off for them ([000601e](https://github.com/replycleverly/replycleverly-dashboard/commit/000601e91a32c0231ccadc7c25603494f4a024fb))
* **conversations:** add conversations.kind and show the post a comment is on ([3f9dd0f](https://github.com/replycleverly/replycleverly-dashboard/commit/3f9dd0f7296b8d5a5fd70f0097d828ccea9d3b83))
* **conversations:** rename the Comments & Stories view to Comments ([5507507](https://github.com/replycleverly/replycleverly-dashboard/commit/5507507251020eb20ee142634e3c6648b4993b62))
* **integrations:** drive the comment AI toggle from integration_providers ([f285331](https://github.com/replycleverly/replycleverly-dashboard/commit/f285331dc7c6b652845924c4c37257b0d9280a6c))

## [0.2.53](https://github.com/replycleverly/replycleverly-dashboard/compare/replycleverly-dashboard-v0.2.52...replycleverly-dashboard-v0.2.53) (2026-10-06)


### Features

* **channels:** add Threads to integrations with Nango connect flow ([e37d8ef](https://github.com/replycleverly/replycleverly-dashboard/commit/e37d8ef86a6ee7a947133efcf1bbff5292210c86))
* **channels:** add Threads to integrations with Nango connect flow ([d8229d6](https://github.com/replycleverly/replycleverly-dashboard/commit/d8229d6c167bb499f019e391838ea2f45e97ccae))

## [0.2.52](https://github.com/replycleverly/replycleverly-dashboard/compare/replycleverly-dashboard-v0.2.51...replycleverly-dashboard-v0.2.52) (2026-10-06)


### Bug Fixes

* **widget-websocket:** send plain text on channels other than the web widget ([4fd1432](https://github.com/replycleverly/replycleverly-dashboard/commit/4fd143244a6cbb2f6f433d7c91c90f94f269d6ad))
* **widget-websocket:** send plain text on channels other than the web… ([f5e9c95](https://github.com/replycleverly/replycleverly-dashboard/commit/f5e9c95cd41463284f8724ba1102178f3292b3c8))

## [0.2.51](https://github.com/replycleverly/replycleverly-dashboard/compare/replycleverly-dashboard-v0.2.50...replycleverly-dashboard-v0.2.51) (2026-10-06)


### Features

* **ai-agent:** lock deployment toggle for channels that aren't avail… ([494c35a](https://github.com/replycleverly/replycleverly-dashboard/commit/494c35a14f5d3feb0269a7237f1669153f82cd8c))
* **ai-agent:** lock deployment toggle for channels that aren't available ([4e953b9](https://github.com/replycleverly/replycleverly-dashboard/commit/4e953b948d7ee5ba37d6f4fa4ae5067ded454ca2))
* **whatsapp:** add team-scoped webhook URL and token generator ([247d29e](https://github.com/replycleverly/replycleverly-dashboard/commit/247d29edd923f731c7470e791555c25790f1590b))
* **whatsapp:** add team-scoped webhook URL and token generator ([5aec997](https://github.com/replycleverly/replycleverly-dashboard/commit/5aec99760fd450ab9ae3d154da2b0c1e0468975e))
* **whatsapp:** save the webhook verify token on its own ([8dca5a3](https://github.com/replycleverly/replycleverly-dashboard/commit/8dca5a3bd53ccfb1e23fd6e4df69ff4363a53b7b))


### Bug Fixes

* **widget-websocket:** honor per-channel AI responding toggle ([b16830e](https://github.com/replycleverly/replycleverly-dashboard/commit/b16830e02d813264c80fb17001992bef80c55a93))

## [0.2.50](https://github.com/replycleverly/replycleverly-dashboard/compare/replycleverly-dashboard-v0.2.49...replycleverly-dashboard-v0.2.50) (2026-10-04)


### Features

* **ai:** add skipDataCollection flag for AI Agent test chat ([033bca5](https://github.com/replycleverly/replycleverly-dashboard/commit/033bca51e39b55c332cb32d1d9bac19421ca0b31))
* **ai:** add skipDataCollection flag for AI Agent test chat ([f277866](https://github.com/replycleverly/replycleverly-dashboard/commit/f277866f3d1c99781ef9141eaba2eb7a9de6df14))
* **channels:** connect Instagram through Instagram Login ([49a96a3](https://github.com/replycleverly/replycleverly-dashboard/commit/49a96a391a18226bec9cac5003086bd6da2e1bde))
* **channels:** connect Telegram through Telegram Business and a shar… ([9450d7d](https://github.com/replycleverly/replycleverly-dashboard/commit/9450d7dc6a7cfec52841074d32e14097aae4f89f))
* **channels:** connect Telegram through Telegram Business and a shared bot ([24894bb](https://github.com/replycleverly/replycleverly-dashboard/commit/24894bbc57051c3d68973077644b85dfd8f7bbfd))
* **channels:** connect TikTok through Nango OAuth ([016ddbb](https://github.com/replycleverly/replycleverly-dashboard/commit/016ddbba73aac27d2b0076505e272926e04c3738))
* **channels:** connect WhatsApp manually with Meta credentials ([fd58bf2](https://github.com/replycleverly/replycleverly-dashboard/commit/fd58bf2acf96b92c279ebe3826254c7fcb5cf949))
* **channels:** Nango Meta webhooks and TikTok comments ([3816d42](https://github.com/replycleverly/replycleverly-dashboard/commit/3816d429dbe4dc8281224485821773850f4f3b2e))
* **package-lock.json:** installed ([0241060](https://github.com/replycleverly/replycleverly-dashboard/commit/0241060030fc50feb5b4286fd1ad72fae7ae31a4))


### Bug Fixes

* **channels:** render AI Markdown as formatting in Telegram replies ([b09f6c4](https://github.com/replycleverly/replycleverly-dashboard/commit/b09f6c4e925e51b5b0cae2e00d1642e57146d36d))

## [0.2.49](https://github.com/replycleverly/replycleverly-dashboard/compare/replycleverly-dashboard-v0.2.48...replycleverly-dashboard-v0.2.49) (2026-10-01)


### Features

* **worker:** log the searched query in turn telemetry ([9431fb8](https://github.com/replycleverly/replycleverly-dashboard/commit/9431fb8e8954cefdc8c742466d99a5d1155b0142))


### Bug Fixes

* **widget:** keep bold formatting in AI replies ([1231647](https://github.com/replycleverly/replycleverly-dashboard/commit/12316472f4b941d162efd6d5acbca0771ca319f3))
* **widget:** keep bold formatting in AI replies and log the searched query ([6060fd9](https://github.com/replycleverly/replycleverly-dashboard/commit/6060fd9ddb198bd2947f74b6842899bff0832c85))


### Build System

* regenerate package-lock.json so npm ci passes ([4ab4cd8](https://github.com/replycleverly/replycleverly-dashboard/commit/4ab4cd8e3a4625e446571512a12737564aca5080))
* regenerate package-lock.json so npm ci passes ([02cb5c5](https://github.com/replycleverly/replycleverly-dashboard/commit/02cb5c510cb7c45b04d92b035854dac424f4ee81))

## [0.2.48](https://github.com/replycleverly/replycleverly-dashboard/compare/replycleverly-dashboard-v0.2.47...replycleverly-dashboard-v0.2.48) (2026-10-01)


### Features

* **inbox:** render markdown, cards and buttons in messages ([5062682](https://github.com/replycleverly/replycleverly-dashboard/commit/50626825c6cdf89d59a0ced312b0a7a8df21941f))


### Bug Fixes

* **widget:** strip em dashes from AI replies ([39c033f](https://github.com/replycleverly/replycleverly-dashboard/commit/39c033febe30f4400f9f1c35ecca7d923e32de99))

## [0.2.47](https://github.com/replycleverly/replycleverly-dashboard/compare/replycleverly-dashboard-v0.2.46...replycleverly-dashboard-v0.2.47) (2026-10-01)


### Bug Fixes

* **reports:** show conversations by channel as vertical columns ([469bfa0](https://github.com/replycleverly/replycleverly-dashboard/commit/469bfa0e236da5d28ed6c6a383837b9204bc56f2))

## [0.2.46](https://github.com/replycleverly/replycleverly-dashboard/compare/replycleverly-dashboard-v0.2.45...replycleverly-dashboard-v0.2.46) (2026-10-01)


### Features

* **reports:** add channel report with charts and Excel export ([d26aece](https://github.com/replycleverly/replycleverly-dashboard/commit/d26aece3c913b5038a2b7ebbcbd259791cb09065))

## [0.2.45](https://github.com/replycleverly/replycleverly-dashboard/compare/replycleverly-dashboard-v0.2.44...replycleverly-dashboard-v0.2.45) (2026-09-30)


### Features

* keep voice recordings and audit logs in private R2 buckets ([731c1da](https://github.com/replycleverly/replycleverly-dashboard/commit/731c1da5df1d34a18aa53259670eef9eefecd393))
* **voice:** store call recordings in a private bucket and play via signed links ([21343c4](https://github.com/replycleverly/replycleverly-dashboard/commit/21343c46dcac88d33389b480216d7a2075cab7bd))


### Bug Fixes

* **audit:** archive audit logs to a dedicated private R2 bucket ([80af7f7](https://github.com/replycleverly/replycleverly-dashboard/commit/80af7f7615047ff577202e5d00c84592c9da7dcc))
* **widget-websocket:** supply id on voice call summary message ([f2533e3](https://github.com/replycleverly/replycleverly-dashboard/commit/f2533e3dca047efbddda5bb38e562a56dc10de3e))

## [0.2.44](https://github.com/replycleverly/replycleverly-dashboard/compare/replycleverly-dashboard-v0.2.43...replycleverly-dashboard-v0.2.44) (2026-09-30)


### Bug Fixes

* **widget-websocket:** supply id when saving voice transcript turns ([12d4784](https://github.com/replycleverly/replycleverly-dashboard/commit/12d4784d07cc070602e049f2423e47d5ce2bbd4f))
* **widget-websocket:** supply id when saving voice transcript turns ([c1f534a](https://github.com/replycleverly/replycleverly-dashboard/commit/c1f534aba797b487eb422893d86336acd9ace204))

## [0.2.43](https://github.com/replycleverly/replycleverly-dashboard/compare/replycleverly-dashboard-v0.2.42...replycleverly-dashboard-v0.2.43) (2026-09-30)


### Bug Fixes

* **tickets:** show customer name only in ticket list ([2023015](https://github.com/replycleverly/replycleverly-dashboard/commit/2023015597b47854c8484e347c585529463f7633))
* **tickets:** show customer name only in ticket list ([9491198](https://github.com/replycleverly/replycleverly-dashboard/commit/94911980cbf98eb8cbb79ad9f6854248c7a1601a))

## [0.2.42](https://github.com/replycleverly/replycleverly-dashboard/compare/replycleverly-dashboard-v0.2.41...replycleverly-dashboard-v0.2.42) (2026-09-30)


### Features

* **alerts:** open ticket from alert View and add View conversation button ([91a5525](https://github.com/replycleverly/replycleverly-dashboard/commit/91a55250e8d17a17a7e9fefa830e6cc8ae0ee1cb))


### Bug Fixes

* **ai-agent:** require ai_setup.manage and audit guardrail saves ([92f088b](https://github.com/replycleverly/replycleverly-dashboard/commit/92f088bf190d449a4548f0136b66f7706f114177))
* **ai-agent:** require ai_setup.manage and audit guardrail saves ([de6acbc](https://github.com/replycleverly/replycleverly-dashboard/commit/de6acbc636b1cad98d0f28c77153bb2cda7a5beb))

## [0.2.41](https://github.com/replycleverly/replycleverly-dashboard/compare/replycleverly-dashboard-v0.2.40...replycleverly-dashboard-v0.2.41) (2026-09-29)


### Bug Fixes

* **audit:** accept CLOUDFLARE_ACCOUNT_ID in audit archive ([16111e3](https://github.com/replycleverly/replycleverly-dashboard/commit/16111e3f1ceaac7fe4014f5ec0f0f57e2b97c07a))
* **audit:** accept CLOUDFLARE_ACCOUNT_ID in audit archive ([0f4fdd8](https://github.com/replycleverly/replycleverly-dashboard/commit/0f4fdd821e0d42f695c124ccae250e8521c6e919))

## [0.2.40](https://github.com/replycleverly/replycleverly-dashboard/compare/replycleverly-dashboard-v0.2.39...replycleverly-dashboard-v0.2.40) (2026-09-29)


### Bug Fixes

* **link-refresh:** read error response body once ([186fc80](https://github.com/replycleverly/replycleverly-dashboard/commit/186fc80870efee7cca1ffa64b28a5d980f635a1d))
* **link-refresh:** read error response body once ([f153da5](https://github.com/replycleverly/replycleverly-dashboard/commit/f153da525223234e5f0cde17f7b19c31d6c531b6))

## [0.2.39](https://github.com/replycleverly/replycleverly-dashboard/compare/replycleverly-dashboard-v0.2.38...replycleverly-dashboard-v0.2.39) (2026-09-29)


### Bug Fixes

* **mcp.json:** update Supabase project reference URL for production e… ([3ff505d](https://github.com/replycleverly/replycleverly-dashboard/commit/3ff505d3bc5fb4cda313fa06b741e3956854d953))
* **mcp.json:** update Supabase project reference URL for production environment ([6db10dc](https://github.com/replycleverly/replycleverly-dashboard/commit/6db10dc4c5d96121c014568365c84c48a827fb4a))

## [0.2.38](https://github.com/replycleverly/replycleverly-dashboard/compare/replycleverly-dashboard-v0.2.37...replycleverly-dashboard-v0.2.38) (2026-09-28)


### Bug Fixes

* **widget-websocket:** stop supabase auth ticker blocking DO hibernation ([015c7b4](https://github.com/replycleverly/replycleverly-dashboard/commit/015c7b40de64f205dcf3894d52ae060c85df7149))
* **widget-websocket:** stop supabase auth ticker blocking DO hibernation ([4a18832](https://github.com/replycleverly/replycleverly-dashboard/commit/4a18832a2fa56e9de7173f36837bbd1a9f120904))

## [0.2.37](https://github.com/replycleverly/replycleverly-dashboard/compare/replycleverly-dashboard-v0.2.36...replycleverly-dashboard-v0.2.37) (2026-09-28)


### Bug Fixes

* **wrangler:** update SUPABASE_URL for production environment ([a303375](https://github.com/replycleverly/replycleverly-dashboard/commit/a30337540e0bb1500b0108dd337124680d70bef1))

## [0.2.36](https://github.com/replycleverly/replycleverly-dashboard/compare/replycleverly-dashboard-v0.2.35...replycleverly-dashboard-v0.2.36) (2026-09-28)


### Features

* **migrations:** drop unused affiliate_users table and its enum ([d03324b](https://github.com/replycleverly/replycleverly-dashboard/commit/d03324b0765831070ef543a82a23c1d9ab9e39e2))
* **migrations:** drop unused affiliate_users table and its enum ([3393659](https://github.com/replycleverly/replycleverly-dashboard/commit/3393659fe6a919d781440fe6babecf95e212b437))

## [0.2.35](https://github.com/replycleverly/replycleverly-dashboard/compare/replycleverly-dashboard-v0.2.34...replycleverly-dashboard-v0.2.35) (2026-09-28)


### Features

* **layout:** add default URL configuration for deployment ([d50ee5d](https://github.com/replycleverly/replycleverly-dashboard/commit/d50ee5deb48cbecfe1d6d9f07f39f4d48e18b06d))

## [0.2.34](https://github.com/replycleverly/replycleverly-dashboard/compare/replycleverly-dashboard-v0.2.33...replycleverly-dashboard-v0.2.34) (2026-09-28)


### Features

* **knowledge:** refresh websites daily at 10:00 Qatar time ([cd79d59](https://github.com/replycleverly/replycleverly-dashboard/commit/cd79d5948c4d024a3d1b0f20a16ba9ad756e36a3))


### Bug Fixes

* alert deep links, All inbox filter, ticket customer, reports custody, widget sizing, 10:00 KB refresh ([9b454fd](https://github.com/replycleverly/replycleverly-dashboard/commit/9b454fd2b1ed3bfc5eb9bfce35207783d4f67813))
* **alerts:** open the exact conversation from alert View and queue toast ([dc4b77a](https://github.com/replycleverly/replycleverly-dashboard/commit/dc4b77a34f53849fc204e4bace92eecb51dcde3d))
* **dashboard:** replace hard-coded dashboard cards with live data ([f8ee990](https://github.com/replycleverly/replycleverly-dashboard/commit/f8ee990805138aaed5485f89b92a1ba7d657a96d))
* **dashboard:** replace hard-coded dashboard cards with live data ([321d684](https://github.com/replycleverly/replycleverly-dashboard/commit/321d68400fe21b5360dc1a65ac262495fdc0f764))
* **dashboard:** scope Open Tickets card to the selected date range ([3e5e3e9](https://github.com/replycleverly/replycleverly-dashboard/commit/3e5e3e928807f48d67ed929c1e848f1e2ea84acd))
* **inbox:** show every conversation by default on AI Handled and All Messages ([a05675b](https://github.com/replycleverly/replycleverly-dashboard/commit/a05675bc2d345b5e038a15d77af755081eecec81))
* **reports:** count only chats waiting for an agent as unassigned ([5d09df1](https://github.com/replycleverly/replycleverly-dashboard/commit/5d09df1265c3e0d97a8167895c9b5247630fa238))
* **tickets:** show the customer on AI tickets and surface drawer errors ([e838017](https://github.com/replycleverly/replycleverly-dashboard/commit/e838017ad0cbd75c727cdcf96b55243cbd205f4a))
* **widget:** fit the chat panel to laptop and mobile screens ([9958a21](https://github.com/replycleverly/replycleverly-dashboard/commit/9958a212dc41ddbda099de6e83785357401b9794))

## [0.2.33](https://github.com/replycleverly/replycleverly-dashboard/compare/replycleverly-dashboard-v0.2.32...replycleverly-dashboard-v0.2.33) (2026-09-28)


### Features

* **db:** drop legacy admin_users columns ([2679b8b](https://github.com/replycleverly/replycleverly-dashboard/commit/2679b8bb9412f4885262a72ce0e867573b31982e))
* **db:** drop legacy admin_users columns ([a8b432f](https://github.com/replycleverly/replycleverly-dashboard/commit/a8b432ffb88bfbd99e1b164b3e907aaff9410bb8))

## [0.2.32](https://github.com/replycleverly/replycleverly-dashboard/compare/replycleverly-dashboard-v0.2.31...replycleverly-dashboard-v0.2.32) (2026-09-28)


### Features

* **db:** add admin-console RBAC schema to production ([e60a0bd](https://github.com/replycleverly/replycleverly-dashboard/commit/e60a0bd72f1581f60768eb5bb41f5e30459ad37d))
* **db:** add admin-console RBAC schema to production ([342e5e1](https://github.com/replycleverly/replycleverly-dashboard/commit/342e5e1b669a33a9f1afe2242a2a673f2e7a3cf1))

## [0.2.31](https://github.com/replycleverly/replycleverly-dashboard/compare/replycleverly-dashboard-v0.2.30...replycleverly-dashboard-v0.2.31) (2026-09-26)


### Features

* **auth:** add show/hide password toggle to login form ([fc4604b](https://github.com/replycleverly/replycleverly-dashboard/commit/fc4604bdffef74dae0d0b5c0175b37057202f0e4))


### Bug Fixes

* **onboarding:** add sign-out option to first-team dialog ([8086675](https://github.com/replycleverly/replycleverly-dashboard/commit/80866758dada6428423bacb93dec150b94a86c4c))

## [0.2.30](https://github.com/replycleverly/replycleverly-dashboard/compare/replycleverly-dashboard-v0.2.29...replycleverly-dashboard-v0.2.30) (2026-09-26)


### Bug Fixes

* **reports:** cap custom date range at today on the server ([849a7f2](https://github.com/replycleverly/replycleverly-dashboard/commit/849a7f2d269ee666ca8889a4fd2dbdc4d1993cbf))

## [0.2.29](https://github.com/replycleverly/replycleverly-dashboard/compare/replycleverly-dashboard-v0.2.28...replycleverly-dashboard-v0.2.29) (2026-09-25)


### Features

* **reports:** add date filter and per-channel breakdown to Conversation Reports ([587b66f](https://github.com/replycleverly/replycleverly-dashboard/commit/587b66f471a5334095580847b9ea02f8c6b6e37a))
* **reports:** add date filter and vertical channel chart to Message Feedback ([a4b65f0](https://github.com/replycleverly/replycleverly-dashboard/commit/a4b65f021e7a0778dba84c76b8c79bcfb74aaa70))
* **reports:** add date filter and vertical score chart to CSAT Reports ([c9718a6](https://github.com/replycleverly/replycleverly-dashboard/commit/c9718a6313f6f406fe044a14a74ca775522fb0e5))
* **reports:** add date range filter to Agent Reports ([20f7ca2](https://github.com/replycleverly/replycleverly-dashboard/commit/20f7ca2d303f67862af4f6499ce5fa34cf812cee))
* **reports:** add date range filter to Reports overview ([f777a81](https://github.com/replycleverly/replycleverly-dashboard/commit/f777a81f0f7ad8fa455a2b9bc658479747efef18))
* **reports:** add date range filters and new charts across Reports ([89a1a53](https://github.com/replycleverly/replycleverly-dashboard/commit/89a1a5321aa91172ff2bf5781e6f70dc4dd56edc))
* **reports:** rebuild "Conversations over time" as a labelled bar chart ([bf6f86e](https://github.com/replycleverly/replycleverly-dashboard/commit/bf6f86e6edf0a3203d85e2797a73eea594756ecf))

## [0.2.28](https://github.com/replycleverly/replycleverly-dashboard/compare/replycleverly-dashboard-v0.2.27...replycleverly-dashboard-v0.2.28) (2026-09-25)


### Features

* **reports:** add per-agent bar chart to Agent Reports ([74edf9d](https://github.com/replycleverly/replycleverly-dashboard/commit/74edf9d6b5d480cc04ba6aeb5048138e229349c2))
* **reports:** add per-agent bar chart to Agent Reports ([d7d0a5c](https://github.com/replycleverly/replycleverly-dashboard/commit/d7d0a5c4c5a3547675597bb7784326b0944b809e))

## [0.2.27](https://github.com/replycleverly/replycleverly-dashboard/compare/replycleverly-dashboard-v0.2.26...replycleverly-dashboard-v0.2.27) (2026-09-25)


### Features

* **reports:** add booking charts by team member and over time ([0b579d0](https://github.com/replycleverly/replycleverly-dashboard/commit/0b579d09152ed63103885ba76b8d29eb1c7f18ed))
* **reports:** add booking charts by team member and over time ([dffe56d](https://github.com/replycleverly/replycleverly-dashboard/commit/dffe56dfdbb994fd3e270befab01b046b099d7bc))

## [0.2.26](https://github.com/replycleverly/replycleverly-dashboard/compare/replycleverly-dashboard-v0.2.25...replycleverly-dashboard-v0.2.26) (2026-09-25)


### Features

* **reports:** add booking activity report per person and period ([ebf69b5](https://github.com/replycleverly/replycleverly-dashboard/commit/ebf69b5ee735d0cc43b3d068eaa2918643ff228e))
* **reports:** add booking activity report per person and period ([8d8c786](https://github.com/replycleverly/replycleverly-dashboard/commit/8d8c7861da9d22f2b9351e312ef2879b56a7fcf8))

## [0.2.25](https://github.com/replycleverly/replycleverly-dashboard/compare/replycleverly-dashboard-v0.2.24...replycleverly-dashboard-v0.2.25) (2026-09-24)


### Features

* **booking:** add booked_by 'api' and api_key_id to appointments ([a22c94d](https://github.com/replycleverly/replycleverly-dashboard/commit/a22c94d3255fd349be5088079a5b4ebfdd6529dd))
* **booking:** edit bookings from the dashboard ([c36c295](https://github.com/replycleverly/replycleverly-dashboard/commit/c36c2952d211bb97ca9cba7b9d7ce48b6a81c160))
* **booking:** email customer on dashboard cancel and move ([e9f8daf](https://github.com/replycleverly/replycleverly-dashboard/commit/e9f8daf5a651f3dbd485a01328c7214e0003d7a7))
* **booking:** email customer on manual dashboard bookings ([41cd8d1](https://github.com/replycleverly/replycleverly-dashboard/commit/41cd8d1f673b310191d64a3ce9bbeb79a0036246))
* **booking:** move Booking API card above resources list ([bf5a10c](https://github.com/replycleverly/replycleverly-dashboard/commit/bf5a10c0352d2f23b4b9a0dcb30b48a979798362))
* **booking:** show appointment details in a side sheet ([e937909](https://github.com/replycleverly/replycleverly-dashboard/commit/e937909cceab31968074c978cca578e2cbcdbd2f))


### Bug Fixes

* **booking:** vertically center empty-state text in bookings list ([befc3ec](https://github.com/replycleverly/replycleverly-dashboard/commit/befc3ec1bf7128d310898234d376f716e78a195e))

## [0.2.24](https://github.com/replycleverly/replycleverly-dashboard/compare/replycleverly-dashboard-v0.2.23...replycleverly-dashboard-v0.2.24) (2026-09-23)


### Documentation

* **api:** explain the booking API in the dashboard ([90b9fd1](https://github.com/replycleverly/replycleverly-dashboard/commit/90b9fd11d5cb8b11114061e8d4548d3e35df3b7b))

## [0.2.23](https://github.com/replycleverly/replycleverly-dashboard/compare/replycleverly-dashboard-v0.2.22...replycleverly-dashboard-v0.2.23) (2026-09-23)


### Features

* **api:** add public booking endpoints ([0dbe2d8](https://github.com/replycleverly/replycleverly-dashboard/commit/0dbe2d85111784f655918cb030148fcc2cc74ced))
* **booking:** confirm the cancel and the new time before moving a booking ([25feb66](https://github.com/replycleverly/replycleverly-dashboard/commit/25feb667cfb360dba814da9a83f7cededea4bea4))
* **booking:** show when each booking was made in the bookings list ([088a1e9](https://github.com/replycleverly/replycleverly-dashboard/commit/088a1e9dd08779952d5af21875f4b8ef34e6aee7))
* **email:** record platform emails in email_deliveries ([14ed30f](https://github.com/replycleverly/replycleverly-dashboard/commit/14ed30ff50e5a39531a61f327f0c2c87313633f4))


### Bug Fixes

* **booking:** send the booking email to the customer, and show when a booking was made ([c40fb05](https://github.com/replycleverly/replycleverly-dashboard/commit/c40fb0577e233c3b7201b9a300cb3309ea0e1adf))

## [0.2.22](https://github.com/replycleverly/replycleverly-dashboard/compare/replycleverly-dashboard-v0.2.21...replycleverly-dashboard-v0.2.22) (2026-09-23)


### Features

* **booking:** alert and email the owner when a customer books, moves or cancels ([8fb892f](https://github.com/replycleverly/replycleverly-dashboard/commit/8fb892ffebc049cdc6dfbf94fb5c6b89310a6643))
* **booking:** answer day requests and re-asks from the calendar, not the KB ([56b0c95](https://github.com/replycleverly/replycleverly-dashboard/commit/56b0c951dc1122d5f0fe6f4a6f5aaf482237f4a5))
* **booking:** cancel or move an existing booking from chat ([70b5686](https://github.com/replycleverly/replycleverly-dashboard/commit/70b5686c38ca391dec8a77f3e94def0bc08558bc))
* **booking:** look up an existing booking from chat ([e217269](https://github.com/replycleverly/replycleverly-dashboard/commit/e21726990c7e5f3b1be57e5a4875255208202ce9))
* **booking:** read booking requests from meaning in the intent engine ([9ea595b](https://github.com/replycleverly/replycleverly-dashboard/commit/9ea595bdba75bc744e0025d012c89454d66431d9))
* **booking:** rename to Bookings/Resources and validate schedule limits inline ([2ea1304](https://github.com/replycleverly/replycleverly-dashboard/commit/2ea1304a37df2c77263c3460c94f53f175705561))
* **email:** send booking emails via team SMTP and record every send's status ([de83c47](https://github.com/replycleverly/replycleverly-dashboard/commit/de83c474ad2fd740709e80c317567e9c5a65ed03))


### Bug Fixes

* **booking:** move a booking named by what it is, and ask which day next week ([740d179](https://github.com/replycleverly/replycleverly-dashboard/commit/740d1793f30bf31ab0429320ed15e6d7d94e48af))
* **booking:** readable status badges in dark mode and an email state for older bookings ([56d9a5d](https://github.com/replycleverly/replycleverly-dashboard/commit/56d9a5d44de37b3531c1f179d60cd524faed541a))
* **booking:** use generic customer wording in booking UI ([2a63c51](https://github.com/replycleverly/replycleverly-dashboard/commit/2a63c51112aadf842dabc6c5c20aa1e881de1a82))
* **csat:** always send the rating request when a chat ends ([423ff36](https://github.com/replycleverly/replycleverly-dashboard/commit/423ff365ab76972ff75f8f9a4b364953f25a4e31))
* **widget:** show offered times as chips only, not chips plus the list ([17fd81d](https://github.com/replycleverly/replycleverly-dashboard/commit/17fd81d09bf44c4abd09ca3a1b1fef51bd86347a))

## [0.2.21](https://github.com/replycleverly/replycleverly-dashboard/compare/replycleverly-dashboard-v0.2.20...replycleverly-dashboard-v0.2.21) (2026-09-21)


### Continuous Integration

* **widget:** say which Cloudflare token the purge needs when it is ref… ([e036ded](https://github.com/replycleverly/replycleverly-dashboard/commit/e036ded0e6d6a5e6959d23ef6485cb99d3202c38))

## [0.2.20](https://github.com/replycleverly/replycleverly-dashboard/compare/replycleverly-dashboard-v0.2.19...replycleverly-dashboard-v0.2.20) (2026-09-21)


### Continuous Integration

* **widget:** purge the CDN edge after publishing and shorten stale serving ([bb88e39](https://github.com/replycleverly/replycleverly-dashboard/commit/bb88e3902f93ff1cdfb333ce27375294f6821e89))

## [0.2.19](https://github.com/replycleverly/replycleverly-dashboard/compare/replycleverly-dashboard-v0.2.18...replycleverly-dashboard-v0.2.19) (2026-09-21)


### Features

* **booking:** page the appointment lists on the server and show counts ([d609d47](https://github.com/replycleverly/replycleverly-dashboard/commit/d609d47a86c1c24afc28b14cc998e367fc26c888))
* **booking:** page the appointment lists on the server and show counts ([bc8608f](https://github.com/replycleverly/replycleverly-dashboard/commit/bc8608f2813978a044c7a52fb91dea9a7019b242))

## [0.2.18](https://github.com/replycleverly/replycleverly-dashboard/compare/replycleverly-dashboard-v0.2.17...replycleverly-dashboard-v0.2.18) (2026-09-21)


### Features

* **worker:** book appointments from the chat widget ([7b9c995](https://github.com/replycleverly/replycleverly-dashboard/commit/7b9c995ab3880f0725b9acfd7c522d80efa5cc83))


### Bug Fixes

* **booking:** let cancelled slots be booked again and read pg codes from cause ([1868fa0](https://github.com/replycleverly/replycleverly-dashboard/commit/1868fa00a5132fc36b0cb1ece7415de4888dbb4e))

## [0.2.17](https://github.com/replycleverly/replycleverly-dashboard/compare/replycleverly-dashboard-v0.2.16...replycleverly-dashboard-v0.2.17) (2026-09-21)


### Features

* **booking:** add appointment booking foundation and dashboard ([ceb2858](https://github.com/replycleverly/replycleverly-dashboard/commit/ceb28586973bfd1bb1bf34815d8b204f9fd6e027))
* **booking:** block specific dates (leave, holidays, closures) ([202999b](https://github.com/replycleverly/replycleverly-dashboard/commit/202999b16c1ead465b7561bb3f2ec49057bce375))
* **booking:** confirm before removing a bookable person, and guard the cascade ([2bc77c2](https://github.com/replycleverly/replycleverly-dashboard/commit/2bc77c2966a2d72666d98240ef359dcf9669aa4e))
* **booking:** promote booking discriminator to a messages column ([cee6255](https://github.com/replycleverly/replycleverly-dashboard/commit/cee625530729b3209af3b7a37fbecb722bbe1b3b))
* **booking:** soft-delete bookable people and add a per-person pause toggle ([d518aac](https://github.com/replycleverly/replycleverly-dashboard/commit/d518aac5d1fac04349ff853a7804e16dde303d71))
* **booking:** surface the team booking switch on the Booking page ([fd08a73](https://github.com/replycleverly/replycleverly-dashboard/commit/fd08a732aaee43e98d7a51759a9fafe1430d55e2))
* **booking:** worker-facing booking endpoints and an expired-hold sweeper ([a676f83](https://github.com/replycleverly/replycleverly-dashboard/commit/a676f839b7793d59f16ab978d4783c880fecab72))
* **members:** remove member deletes the login and leaves the list ([cd9051f](https://github.com/replycleverly/replycleverly-dashboard/commit/cd9051fb888b43d4887eb005030c258ecde19cad))
* **worker:** booking intent prefilter and dashboard booking client ([69b6dd4](https://github.com/replycleverly/replycleverly-dashboard/commit/69b6dd4c622117c91a764d85be4952dd17e50b0d))
* **workers:** rc-booking-holds Cloudflare cron for expired holds ([58b70b1](https://github.com/replycleverly/replycleverly-dashboard/commit/58b70b10908c58840ab52b751e0aaac6217b8bf7))


### Bug Fixes

* **booking:** lay the Take bookings card out as a row ([ab7c3b1](https://github.com/replycleverly/replycleverly-dashboard/commit/ab7c3b1582c150d4eb66f904aefb55ae47d7918d))
* **booking:** let working hours be set on a new person's first save ([e53f132](https://github.com/replycleverly/replycleverly-dashboard/commit/e53f132ca1e82ce38a426995414ad3c3ddf77f66))
* **booking:** validate blocked-date ranges against today and each other ([7b4b131](https://github.com/replycleverly/replycleverly-dashboard/commit/7b4b131896885a9c499d6503e0fa6af9fbb7ecd4))
* **members:** remove a member from the org, not just one team ([afaac45](https://github.com/replycleverly/replycleverly-dashboard/commit/afaac450fcc8a33818b50d64e86f106ce5a09c78))
* **ui:** make the switch visible in light mode ([7334a88](https://github.com/replycleverly/replycleverly-dashboard/commit/7334a88213a06de4b6752ffe6e6a7ff8ceb5a4d2))


### Code Refactoring

* **booking:** self-heal expired holds, demoting the cron to a backstop ([ceab191](https://github.com/replycleverly/replycleverly-dashboard/commit/ceab191e74d866b10f4f400080b866de1215e3a6))

## [0.2.16](https://github.com/replycleverly/replycleverly-dashboard/compare/replycleverly-dashboard-v0.2.15...replycleverly-dashboard-v0.2.16) (2026-09-14)


### Features

* **conversations:** implement conversation closure handling and tick… ([b22a7e0](https://github.com/replycleverly/replycleverly-dashboard/commit/b22a7e01b040a9053dd9727c155c649e6f876e2f))
* **conversations:** implement conversation closure handling and ticket creation ([041b9dc](https://github.com/replycleverly/replycleverly-dashboard/commit/041b9dcb3be9edb58d967853a2b474ef321ea719))

## [0.2.15](https://github.com/replycleverly/replycleverly-dashboard/compare/replycleverly-dashboard-v0.2.14...replycleverly-dashboard-v0.2.15) (2026-09-14)


### Features

* **analytics:** integrate Google Analytics 4 and Microsoft Clarity for enhanced tracking ([02b7922](https://github.com/replycleverly/replycleverly-dashboard/commit/02b79220c17df75688ee924da75e08129fd2db8d))
* **conversations:** enhance conversation management with tooltips for AI and team release options ([0e0c46e](https://github.com/replycleverly/replycleverly-dashboard/commit/0e0c46e77133009f0568b47b41611450c91d6414))
* **live-agents:** add user_profile.agent_display_name ([53f290e](https://github.com/replycleverly/replycleverly-dashboard/commit/53f290e6b563e5b669923e2ca00583bf495b0036))
* **live-agents:** implement agent management features including adding and renaming agents ([7265232](https://github.com/replycleverly/replycleverly-dashboard/commit/72652327c52763e41e871547a06c240d7206d279))
* **rich-media:** implement image handling rules for knowledge chunks ([8e710c7](https://github.com/replycleverly/replycleverly-dashboard/commit/8e710c70a145fbe31377aba2f3882ce3dea3a3ae))
* **widget-worker:** raise a ticket when the AI has no answer ([3fa1ef6](https://github.com/replycleverly/replycleverly-dashboard/commit/3fa1ef61ab79d61984aa39f2a3a694f56583203c))
* **widget:** enhance audio playback handling with sample rate and jitter buffer ([e244eca](https://github.com/replycleverly/replycleverly-dashboard/commit/e244eca0a3f60257d3ea7a3f4e7a1d5acea5ff62))


### Bug Fixes

* **entitlements:** update AI Chat Assist feature eligibility for Starter plan ([db0c343](https://github.com/replycleverly/replycleverly-dashboard/commit/db0c343c4ac3b9c1274115a683d4f3966481fc11))


### Reverts

* "feat(live-agents): add user_profile.agent_display_name" ([627f818](https://github.com/replycleverly/replycleverly-dashboard/commit/627f818a8bffbf52d2f4174b062810d88da77579))


### Code Refactoring

* **embedder:** update embedding triggers for document and row handling ([acadf96](https://github.com/replycleverly/replycleverly-dashboard/commit/acadf96fd5d33d3c43d375764e8df762bff91f4f))


### Documentation

* **live-agents:** scope agent_display_name to chat and reports ([124312d](https://github.com/replycleverly/replycleverly-dashboard/commit/124312dee63151a5469f2a57efaa0f752d6b8483))

## [0.2.14](https://github.com/replycleverly/replycleverly-dashboard/compare/replycleverly-dashboard-v0.2.13...replycleverly-dashboard-v0.2.14) (2026-08-21)


### Features

* **ai-agent:** implement advanced voice settings for real-time audio calls ([1d57151](https://github.com/replycleverly/replycleverly-dashboard/commit/1d5715117d412a9bdfb2b3126ae91a52bf7eb767))
* **ai-agent:** integrate ticket fallback readiness into AI Agent wizard and setup steps ([bb292b2](https://github.com/replycleverly/replycleverly-dashboard/commit/bb292b2304cd01d673bd4a0485022614577e7f1d))
* **ai-agent:** standardize launcher background color across components ([eaf10ed](https://github.com/replycleverly/replycleverly-dashboard/commit/eaf10ed5a71fbf40938e164f9c2fc97f0b118f79))
* **business-settings:** implement channels_enabled toggle for business communication ([ff91637](https://github.com/replycleverly/replycleverly-dashboard/commit/ff916379145706eba230f18120803c3f34b96c14))
* **chat-room:** add conversation resolved notification for idle timeouts ([7f3844b](https://github.com/replycleverly/replycleverly-dashboard/commit/7f3844b80b4c5607f300cb29e98cb4e19e19ae44))
* **contact-capture:** enhance contact details handling with custom fields support ([fe785d7](https://github.com/replycleverly/replycleverly-dashboard/commit/fe785d7ef4e9c5e3786c4d469d5572b123ce41c6))
* **contact-capture:** enhance contact management by filling missing fields and reusing existing contacts ([2bdcf33](https://github.com/replycleverly/replycleverly-dashboard/commit/2bdcf33ced08e5eb120c206d5ddab989c577c119))
* **csat:** enhance CSAT handling and conversation resolution logic ([be78ed1](https://github.com/replycleverly/replycleverly-dashboard/commit/be78ed145ab467b96c5caf1dd91399eba0cdff0b))
* **csat:** implement CSAT rating contract and tests ([17cad04](https://github.com/replycleverly/replycleverly-dashboard/commit/17cad04b0e4bf059609ec9af0466149341adba64))
* **links-section:** clarify URL indexing behavior for AI training ([ef1ac10](https://github.com/replycleverly/replycleverly-dashboard/commit/ef1ac10a01e2726c2ce176005f22409958ce4f9a))
* **logging:** add preview function for log content truncation ([510b6ea](https://github.com/replycleverly/replycleverly-dashboard/commit/510b6ea25e26e243635c878d2830b06ffb331abd))
* **logging:** implement structured logging across various workers ([db3c498](https://github.com/replycleverly/replycleverly-dashboard/commit/db3c4981ae5916516519e89bbb38fb398f0097d5))
* **rc-widget-websocket:** enable logpush feature in wrangler configuration ([b5e9ef7](https://github.com/replycleverly/replycleverly-dashboard/commit/b5e9ef7357e7c6d0751a81b76d7855ad78e94952))
* **smtp-integration:** enhance SMTP settings management with verification and test email functionality ([f343450](https://github.com/replycleverly/replycleverly-dashboard/commit/f343450fd8a856589ac06c07949e0a326c59e85b))


### Bug Fixes

* **rc-widget-websocket:** remove logpush configuration from wrangler.jsonc ([6155787](https://github.com/replycleverly/replycleverly-dashboard/commit/61557870587a72eb3d25aa59bc74232bdfeb7088))
* **widget-frame:** ensure consistent application of widget colors and properties ([6169a1e](https://github.com/replycleverly/replycleverly-dashboard/commit/6169a1eae6f0e1885598363e2d3dd8b735f1ffbd))
* **widget-middleware:** update conversation_id handling for new sessions ([177be69](https://github.com/replycleverly/replycleverly-dashboard/commit/177be6993cfbbfbf9106d93ebe8eac5e3338bf18))


### Code Refactoring

* **globals.css:** update biz-adv-voice-panel styles for improved visibility ([4496691](https://github.com/replycleverly/replycleverly-dashboard/commit/4496691e5fdf8b23ed87750ea744e240c6d01183))
* **links-section:** consolidate URL indexing information for clarity ([228be1b](https://github.com/replycleverly/replycleverly-dashboard/commit/228be1b8aff035231b83d3037f27efabc706b7e4))
* **system_ai_tones_seed.sql:** update tone prompts for consistency and clarity ([8e50e4d](https://github.com/replycleverly/replycleverly-dashboard/commit/8e50e4d8fc40b6e1c7bb337cafd6e40439f0c297))

## [0.2.13](https://github.com/replycleverly/replycleverly-dashboard/compare/replycleverly-dashboard-v0.2.12...replycleverly-dashboard-v0.2.13) (2026-08-15)


### Features

* **customer-service:** implement behaviour detection for complaints and frustration escalation ([d05520d](https://github.com/replycleverly/replycleverly-dashboard/commit/d05520dec287876362548fe979f2e1fc90d53b99))
* **customer-service:** implement trigger word limit and UI enhancements ([c18e35f](https://github.com/replycleverly/replycleverly-dashboard/commit/c18e35f94b624ee4d4c089cc1b8531ed960bc002))

## [0.2.12](https://github.com/replycleverly/replycleverly-dashboard/compare/replycleverly-dashboard-v0.2.11...replycleverly-dashboard-v0.2.12) (2026-08-14)


### Features

* **conversations:** enhance timestamp formatting for conversations and messages ([da7e814](https://github.com/replycleverly/replycleverly-dashboard/commit/da7e8146746decf5bbfc0eae8e7f347cf8c349a5))
* **conversations:** implement conversation status filters for improved inbox management ([ba88980](https://github.com/replycleverly/replycleverly-dashboard/commit/ba88980f5aeb31305b16e22087a42fd97e21d76e))
* **csat:** migrate CSAT data from metadata to dedicated columns in conversations ([9e6e4b3](https://github.com/replycleverly/replycleverly-dashboard/commit/9e6e4b30a665cc21c6ad73309e8b5c5c459051b7))
* **dashboard:** enhance sidebar navigation with query parameter handling ([7e65735](https://github.com/replycleverly/replycleverly-dashboard/commit/7e6573568b4d100ce96525aa584d76ee4af14e09))
* **knowledge-base:** add manual re-crawl functionality for indexed links ([e25da6c](https://github.com/replycleverly/replycleverly-dashboard/commit/e25da6c371c68e11c4e26ef95b476448e41aa24e))
* **scraping:** integrate Cloudflare Browser Rendering for enhanced website scraping ([928cb33](https://github.com/replycleverly/replycleverly-dashboard/commit/928cb33fa4e5a7610bcebb6e82ce5ecc31674a97))
* **supabase:** integrate Supabase client for database operations ([240d995](https://github.com/replycleverly/replycleverly-dashboard/commit/240d995bd9994fb05496a39833933ef3a545daeb))
* **widget:** refactor availability handling and remove polling mechanism ([b71cd90](https://github.com/replycleverly/replycleverly-dashboard/commit/b71cd90d18003ac01b9cc109a8e2a70f3c116749))


### Bug Fixes

* **index:** update bucket references in documentation for clarity ([8cb5afd](https://github.com/replycleverly/replycleverly-dashboard/commit/8cb5afd3d7de5963503d2ecb6fdb4c9bfe85c16e))


### Code Refactoring

* **integrations:** streamline integration catalog and remove static fallbacks ([0ab5805](https://github.com/replycleverly/replycleverly-dashboard/commit/0ab58058cf6401e2b77d8561e149fe0c9c76327c))

## [0.2.11](https://github.com/replycleverly/replycleverly-dashboard/compare/replycleverly-dashboard-v0.2.10...replycleverly-dashboard-v0.2.11) (2026-08-13)


### Features

* **reviews:** temporarily park ReviewsPage behind a "coming soon" panel ([8b897fc](https://github.com/replycleverly/replycleverly-dashboard/commit/8b897fc89917ede96efb3d2f64ed10910fb9661f))

## [0.2.10](https://github.com/replycleverly/replycleverly-dashboard/compare/replycleverly-dashboard-v0.2.9...replycleverly-dashboard-v0.2.10) (2026-08-12)


### Features

* **index.ts:** add success logging to billing cron process ([e3f2611](https://github.com/replycleverly/replycleverly-dashboard/commit/e3f2611b92277f34a50d0a4ad1a24a8da9329892))
* **wrangler.jsonc:** add additional cron schedule for billing process ([9a9604f](https://github.com/replycleverly/replycleverly-dashboard/commit/9a9604f469e3f36fc346d26b6595ba3b53c97d85))


### Bug Fixes

* **package.json:** update dev script to include environment flag ([21ffc97](https://github.com/replycleverly/replycleverly-dashboard/commit/21ffc97577fd6200664a24890f90ade9a1b8807c))


### Code Refactoring

* **index.ts:** enhance error handling and logging in billing process ([5354441](https://github.com/replycleverly/replycleverly-dashboard/commit/5354441a593d4e88faecbaba74bde5a2b240cf93))

## [0.2.9](https://github.com/replycleverly/replycleverly-dashboard/compare/replycleverly-dashboard-v0.2.8...replycleverly-dashboard-v0.2.9) (2026-08-11)


### Code Refactoring

* **index.ts:** improve code formatting and error handling in billing process ([64d91b1](https://github.com/replycleverly/replycleverly-dashboard/commit/64d91b1a091f4a839d79f0f8601ada75d8a86a52))

## [0.2.8](https://github.com/replycleverly/replycleverly-dashboard/compare/replycleverly-dashboard-v0.2.7...replycleverly-dashboard-v0.2.8) (2026-08-09)


### Features

* **csat:** implement idle CSAT prompt for AI-only conversations ([9393ec5](https://github.com/replycleverly/replycleverly-dashboard/commit/9393ec515ea0903ea977b2f5d0ffa79106066153))

## [0.2.7](https://github.com/replycleverly/replycleverly-dashboard/compare/replycleverly-dashboard-v0.2.6...replycleverly-dashboard-v0.2.7) (2026-08-09)


### Code Refactoring

* **frame.html:** improve code readability and update logo URL ([01206bc](https://github.com/replycleverly/replycleverly-dashboard/commit/01206bc4fc957af3ebc8dffba1ec08dbb4301860))

## [0.2.6](https://github.com/replycleverly/replycleverly-dashboard/compare/replycleverly-dashboard-v0.2.5...replycleverly-dashboard-v0.2.6) (2026-08-08)


### Features

* **ai-agent:** add per-message feedback for AI replies ([e502303](https://github.com/replycleverly/replycleverly-dashboard/commit/e50230306ac41c1e8b8c60146f8f372790f323aa))

## [0.2.5](https://github.com/replycleverly/replycleverly-dashboard/compare/replycleverly-dashboard-v0.2.4...replycleverly-dashboard-v0.2.5) (2026-08-08)


### Features

* **ai-agent:** implement post-chat CSAT configuration in Data Collection step ([18ce10e](https://github.com/replycleverly/replycleverly-dashboard/commit/18ce10ea6e5c50c0242fffc0131a14c5341e8e15))

## [0.2.4](https://github.com/replycleverly/replycleverly-dashboard/compare/replycleverly-dashboard-v0.2.3...replycleverly-dashboard-v0.2.4) (2026-08-08)


### Bug Fixes

* **dashboard:** add redirect to login page for unauthenticated users ([75b8f4d](https://github.com/replycleverly/replycleverly-dashboard/commit/75b8f4d7d4c839c9b17adcdbe9756284da2e1ba3))

## [0.2.3](https://github.com/replycleverly/replycleverly-dashboard/compare/replycleverly-dashboard-v0.2.2...replycleverly-dashboard-v0.2.3) (2026-08-08)


### Features

* **ai-agent:** restrict the web widget to allowed domains ([9d8fe82](https://github.com/replycleverly/replycleverly-dashboard/commit/9d8fe820924c1cdd30217b65d82d63e2b2d36285))
* **ai-agent:** restrict the web widget to allowed domains ([297e0ed](https://github.com/replycleverly/replycleverly-dashboard/commit/297e0ede77afa39cb608ab49379913463150f57d))

## [0.2.2](https://github.com/replycleverly/replycleverly-dashboard/compare/replycleverly-dashboard-v0.2.1...replycleverly-dashboard-v0.2.2) (2026-08-08)


### Features

* **widget:** add header voice call button gated by plan and agent type ([70c1584](https://github.com/replycleverly/replycleverly-dashboard/commit/70c1584ede6726b2b554bc1f47ac7ef748155fb8))
* **widget:** implement credit checks and recording for voice calls ([9e2cf87](https://github.com/replycleverly/replycleverly-dashboard/commit/9e2cf878c2c09cb60c27ff96fd20d55a63bdbb9f))
* **widget:** make Voice Only agents read-only for typed chat ([911709f](https://github.com/replycleverly/replycleverly-dashboard/commit/911709f49cbb0f0cbd104527aa56d3ac5da5bfd1))
* **widget:** show in-call view with live audio level meter ([aa0be99](https://github.com/replycleverly/replycleverly-dashboard/commit/aa0be99b01647c4c598d2ea5102798158b5ce36f))


### Bug Fixes

* **widget:** enhance voice system instruction formatting ([df47375](https://github.com/replycleverly/replycleverly-dashboard/commit/df47375446edce79fdca8223783591838d0aca94))

## [0.2.1](https://github.com/replycleverly/replycleverly-dashboard/compare/replycleverly-dashboard-v0.2.0...replycleverly-dashboard-v0.2.1) (2026-08-07)


### Performance Improvements

* **auth:** deduplicate Supabase auth and profile reads per request ([6cfae73](https://github.com/replycleverly/replycleverly-dashboard/commit/6cfae732b80d2982ba97dc4e8a3866310da5dfd9))
* **cache:** cache plan limits, permission hierarchy and account usage ([c3af6db](https://github.com/replycleverly/replycleverly-dashboard/commit/c3af6dbc212af4e757009e9288db57c61e5a78c6))
* **db:** pin Vercel functions to the database region ([1810262](https://github.com/replycleverly/replycleverly-dashboard/commit/18102621772e544df23221f3556eda72f733a028))
* **widget:** cache widget config in Workers KV ([85ca25d](https://github.com/replycleverly/replycleverly-dashboard/commit/85ca25d0fd2add7fb43c6692d021b91dea6bd91e))

## [0.2.0](https://github.com/replycleverly/replycleverly-dashboard/compare/replycleverly-dashboard-v0.1.5...replycleverly-dashboard-v0.2.0) (2026-08-06)


### ⚠ BREAKING CHANGES

* drops chatbot_scripts.collect_user_info and contact_collection_config and removes the widget /submit-form endpoint. Deploy the worker and widget bundle BEFORE running the DROP COLUMN migration, since the old worker's SELECT still references these columns.

### Features

* **admin:** add platform-admin block for widgets ([1813f6b](https://github.com/replycleverly/replycleverly-dashboard/commit/1813f6ba707fa12fb9f650d21b9f0561e4956366))
* **ai-agent:** add web widget enable/disable with appearance lock ([86fde49](https://github.com/replycleverly/replycleverly-dashboard/commit/86fde495fb6b9c18290d044dfa7cc5b22addf72b))


### Code Refactoring

* remove pre-chat contact-capture form (System B) ([faa4f27](https://github.com/replycleverly/replycleverly-dashboard/commit/faa4f27afb4ae7891b411bb9d4c408260c4fe03d))

## [0.1.5](https://github.com/replycleverly/replycleverly-dashboard/compare/replycleverly-dashboard-v0.1.4...replycleverly-dashboard-v0.1.5) (2026-08-06)


### Code Refactoring

* remove unsupported field types from data collection ([6c0325e](https://github.com/replycleverly/replycleverly-dashboard/commit/6c0325ed4b838ddac8535319c40b48d607dc1040))

## [0.1.4](https://github.com/replycleverly/replycleverly-dashboard/compare/replycleverly-dashboard-v0.1.3...replycleverly-dashboard-v0.1.4) (2026-08-06)


### Features

* **extraction:** add OpenAI backup when Gemini is overloaded ([fa66ae6](https://github.com/replycleverly/replycleverly-dashboard/commit/fa66ae6a80dda69cc04fec3f329a3d7ebbd82bd3))


### Bug Fixes

* **ai:** make KB retrieval keyword-only after bge-m3(1024) retype ([71ec1bc](https://github.com/replycleverly/replycleverly-dashboard/commit/71ec1bca483108e342894704f62250a3e16ae9b1))


### Code Refactoring

* migrate KB embeddings to Cloudflare Workers AI bge-m3 ([126ec0e](https://github.com/replycleverly/replycleverly-dashboard/commit/126ec0ebf7575e2bd9c96f7475e7fb90e3217d96))

## [0.1.3](https://github.com/replycleverly/replycleverly-dashboard/compare/replycleverly-dashboard-v0.1.2...replycleverly-dashboard-v0.1.3) (2026-08-05)


### Code Refactoring

* **embedder:** use shared WEBHOOK_SECRET_KEY, drop EMBEDDER_WEBHOOK_KEY ([cd5613e](https://github.com/replycleverly/replycleverly-dashboard/commit/cd5613e7bb3a02ff2d1d52a9cec4970dadb88584))


### Continuous Integration

* **cloud-run:** pass EMBEDDER_WORKER_URL/KEY to knowledge-doc-handler ([0e7b0e2](https://github.com/replycleverly/replycleverly-dashboard/commit/0e7b0e233d97d363ca0bd94764571ddeeaa4174b))

## [0.1.2](https://github.com/replycleverly/replycleverly-dashboard/compare/replycleverly-dashboard-v0.1.1...replycleverly-dashboard-v0.1.2) (2026-08-05)


### Features

* add GitHub Actions workflow for deploying knowledge embedder ([e336e1c](https://github.com/replycleverly/replycleverly-dashboard/commit/e336e1cbd23e2fc319a681a40c0573d6f8d40715))
* implement GitHub Actions workflow for knowledge embedder deployment ([0e0fb82](https://github.com/replycleverly/replycleverly-dashboard/commit/0e0fb828660608c37188b0ee1f50eef62e745932))

## [0.1.1](https://github.com/replycleverly/replycleverly-dashboard/compare/replycleverly-dashboard-v0.1.0...replycleverly-dashboard-v0.1.1) (2026-08-05)


### Features

* **agent-runtime-config:** Remove noAnswerMessage to centralize handling in teams.fallback_response ([29993ae](https://github.com/replycleverly/replycleverly-dashboard/commit/29993ae851fe087c4d0fcb387f0cd73dbebe7d06))
* **ai-agent-setup:** add custom tone option for user-defined tone descriptions ([db39290](https://github.com/replycleverly/replycleverly-dashboard/commit/db392906188b0e37cf974b69bedf50a53106fb51))
* **ai-agent-wizard:** enhance custom tone handling and snapshot logic ([66ac31b](https://github.com/replycleverly/replycleverly-dashboard/commit/66ac31bd5c371dd49ae67540122d989fce62163b))
* **ai-agent-wizard:** Update no-answer message handling to use teams.fallback_response as the single source of truth ([6ee2eb5](https://github.com/replycleverly/replycleverly-dashboard/commit/6ee2eb576a5fedf3d54dc8a9625f5fd53b49e8d3))
* **ai-agent:** add ColorField component for hex color input ([5c5d90e](https://github.com/replycleverly/replycleverly-dashboard/commit/5c5d90ef83b91308539d9f7eacac663067ce735f))
* **ai-agent:** add font options module for widget appearance ([216d202](https://github.com/replycleverly/replycleverly-dashboard/commit/216d2020d5952c74a0e6eaf183545f5ed088c6a2))
* **ai-agent:** add hex color utility functions for validation and normalization ([3fb01a9](https://github.com/replycleverly/replycleverly-dashboard/commit/3fb01a9389932849d74090e91891255e6891f06c))
* **ai-agent:** add support for custom launcher icon in widget settings ([d8be695](https://github.com/replycleverly/replycleverly-dashboard/commit/d8be695f84fe3fe6201287743aa0841724709e9e))
* **ai-agent:** add widgetToken state to manage chatbot widget identifier ([390cdba](https://github.com/replycleverly/replycleverly-dashboard/commit/390cdba45b18822154805f068524d2568c4269af))
* **ai-agent:** implement dynamic Google Font loading for widget appearance ([5dfae3b](https://github.com/replycleverly/replycleverly-dashboard/commit/5dfae3ba95a331e3ee7f599cf8c8d80674467b95))
* **ai-agent:** restructure Disclaimer section in StepAppearance component ([bd792c8](https://github.com/replycleverly/replycleverly-dashboard/commit/bd792c8ff23a1bd3f24edc0388ee26028c0e365d))
* **ai-setup:** sanitize owner text for prompt injection patterns ([ba74ea9](https://github.com/replycleverly/replycleverly-dashboard/commit/ba74ea9a090ff6e4ad4f539f7ae34a0d43795a9e))
* **answer-engine.ts:** Add known customer details to GenerateChatAnswerParams for improved data collection ([18328af](https://github.com/replycleverly/replycleverly-dashboard/commit/18328afca70dabbceff61dde1d61f7a2be5fcb93))
* **answer-engine:** add support for active CTAs in chat answer generation ([b36fe26](https://github.com/replycleverly/replycleverly-dashboard/commit/b36fe262b84c1603a8478d9e640d41d7edada802))
* **channel_connections:** add authProvider field to specify credential acquisition method ([bb60f31](https://github.com/replycleverly/replycleverly-dashboard/commit/bb60f31d763c5862b92994e3a1ef30475c446857))
* **channel_connections:** enforce required fields for channel connection updates ([2791bce](https://github.com/replycleverly/replycleverly-dashboard/commit/2791bceeb392b555705de1ae5c0df71dcb3e2b80))
* **channel_connections:** refactor channel connection handling and enhance credential parsing ([1590a30](https://github.com/replycleverly/replycleverly-dashboard/commit/1590a300f88940c47e21b4d598d29737f4aaafc0))
* **channel_webhook:** enhance webhook verification logic for Meta channels ([9502e9f](https://github.com/replycleverly/replycleverly-dashboard/commit/9502e9fb611cea9169da49b8cb788728f83f7183))
* **channel-connect:** integrate Nango OAuth for Instagram/Facebook connections ([c13cd27](https://github.com/replycleverly/replycleverly-dashboard/commit/c13cd27670b7f05e458c8f3012c66390d6e97923))
* **channel-connections:** add auth provider and Nango integration fields to channelConnections schema ([8334c2a](https://github.com/replycleverly/replycleverly-dashboard/commit/8334c2a14ece4d652e88d0c81cf210c0290b9513))
* **channel-oauth-connect:** implement OAuth connection flow for Meta channels ([a8d748a](https://github.com/replycleverly/replycleverly-dashboard/commit/a8d748af0c01ed71611062ca725a421354dd8e06))
* **channel-oauth:** add support for Nango-hosted OAuth connection specifications ([80c9ae0](https://github.com/replycleverly/replycleverly-dashboard/commit/80c9ae0ae3d5ec47580c811693bef20eb7fe208a))
* **channel-webhook:** add debug logging for handler, request body, and messages ([e2f7e3a](https://github.com/replycleverly/replycleverly-dashboard/commit/e2f7e3ac3607df39557fd80b59b3557092c32326))
* **channels:** enhance Nango integration key resolution and channel checks ([99f59c4](https://github.com/replycleverly/replycleverly-dashboard/commit/99f59c4a73f07f8ecc94d58b0f26e0fdb2f11966))
* **channels:** implement channel authentication modes and specifications ([9ecf436](https://github.com/replycleverly/replycleverly-dashboard/commit/9ecf43671689beb7914b18c366015cd8e3674271))
* **channels:** require appSecret and verifyToken for Meta channel connections ([fefb92e](https://github.com/replycleverly/replycleverly-dashboard/commit/fefb92e868fbbdb36f42cb57242b7a6c04f76aea))
* **chat-room.types.ts:** Add data_collection_config to TeamWithPlanLimit type for customer data collection configuration ([f574ae9](https://github.com/replycleverly/replycleverly-dashboard/commit/f574ae9e4e15e56433e7044f8213a9b60fe150af))
* **chat-room:** deliver AI-generated answers to external channels for improved visibility ([11eaeb4](https://github.com/replycleverly/replycleverly-dashboard/commit/11eaeb469288a0de5d1a305e753a49445550877c))
* **chat-room:** implement fallback handling for AI responses ([15ac96f](https://github.com/replycleverly/replycleverly-dashboard/commit/15ac96f4aa7e5bc5c612a1d6ad0b114b444d0571))
* **config:** update API_BASE, WEBSOCKET_BASE, and FRAME_ORIGIN to use build-time environment variables ([af40cf9](https://github.com/replycleverly/replycleverly-dashboard/commit/af40cf94b25ce7d2abb8f9138bd4a24f7c112f51))
* **constants:** update deploy snippet URL for widget integration ([8d5dd40](https://github.com/replycleverly/replycleverly-dashboard/commit/8d5dd408c3bb967b6fb4051d7169a1568e2aab87))
* **contact-capture.ts:** Implement contact details extraction and persistence for data collection feature ([80b8d92](https://github.com/replycleverly/replycleverly-dashboard/commit/80b8d9211a782265bc8a112427a88b9627869651))
* **cta-edit-panel:** add component for editing call-to-action buttons ([ed93379](https://github.com/replycleverly/replycleverly-dashboard/commit/ed93379a01900eb0b28c75d661fd4288720cc780))
* **ctas-section:** add functionality for rendering standalone CTAs and integrate into answer generation ([328e699](https://github.com/replycleverly/replycleverly-dashboard/commit/328e699883be592e861bcbce5c5fb190aaccc222))
* **ctas-section:** add user feedback for incomplete CTA form submission ([3268f15](https://github.com/replycleverly/replycleverly-dashboard/commit/3268f1500882ae6d75f445399ed1ad97daf0d48a))
* **ctas-section:** implement delete confirmation dialog and enhance CTA editing functionality ([e47e4c4](https://github.com/replycleverly/replycleverly-dashboard/commit/e47e4c4e181225d0c673eaa5ac15f87c5dce6eab))
* **ctas-section:** remove maxWidth from CTA container for improved layout ([c0396c7](https://github.com/replycleverly/replycleverly-dashboard/commit/c0396c71c045f1ff264c1654666e49962e5f5b1d))
* **customer-service:** wire first-response & resolution SLA to tickets ([9706b7b](https://github.com/replycleverly/replycleverly-dashboard/commit/9706b7b3b82841d858a9c87c4f15e2638818a069))
* **data-collection:** honor required/timing at widget level + make step responsive ([4e3eafd](https://github.com/replycleverly/replycleverly-dashboard/commit/4e3eafdef4a61b681661e550bf2e14f1328ac203))
* **database:** update default extracted content type to 'faq' and backfill existing records ([2556fb6](https://github.com/replycleverly/replycleverly-dashboard/commit/2556fb64be51d05ce0cf338c07a156defc0826bd))
* **dependencies:** add @nangohq/frontend and related packages to package-lock.json ([445a7b0](https://github.com/replycleverly/replycleverly-dashboard/commit/445a7b092640d831023e16a2726445db07321b3d))
* **dependencies:** ensure @nangohq/frontend is included in dependencies ([a5d0a6b](https://github.com/replycleverly/replycleverly-dashboard/commit/a5d0a6b19670f0a69671deb8726ae8e52a2b3952))
* **deploy-widget:** add script to upload built widget bundle to Cloudflare R2 ([0f64c3e](https://github.com/replycleverly/replycleverly-dashboard/commit/0f64c3e9d8a3621f3d8f39cc2bb5a6e37c45b645))
* **driver:** make BASE_URL configurable via APP_BASE_URL environment variable ([9a43f51](https://github.com/replycleverly/replycleverly-dashboard/commit/9a43f51e315f915cd900deeeea13068bdd1f487b))
* **email-templates:** update SQL migration steps and add Vercel protection bypass support ([0b377f2](https://github.com/replycleverly/replycleverly-dashboard/commit/0b377f226dd4504fcd674b687faf5e1f5edabfc6))
* **embedded_signup:** add implementation plan for WhatsApp Embedded Signup flow ([7cfaa1e](https://github.com/replycleverly/replycleverly-dashboard/commit/7cfaa1e06f3e1699fe04a63d3fd6e8633fcaeec7))
* **embedded_signup:** update prerequisites and onboarding options for WhatsApp integration ([60b3b12](https://github.com/replycleverly/replycleverly-dashboard/commit/60b3b12c24ee5ec077ee475d998dd2861eaccba8))
* **env:** add configuration for embeddable chat widget CDN ([2407907](https://github.com/replycleverly/replycleverly-dashboard/commit/24079072dc830bb99d8cb6db1902058a121aaf1c))
* **env:** add Nango configuration for OAuth and webhook integration ([d488ade](https://github.com/replycleverly/replycleverly-dashboard/commit/d488adea53117f953142726f1be14570f934f717))
* **escalation-detector:** add explicit agent request field to escalation schema ([330b1d8](https://github.com/replycleverly/replycleverly-dashboard/commit/330b1d8aa8d41008cb1be933b4dcf3f41e3fa919))
* **escalation-detector:** add explicit agent request flag to escalation response ([7cef21e](https://github.com/replycleverly/replycleverly-dashboard/commit/7cef21e9de4e14ed188bb2da4ee54b0c83120825))
* **fallback-mode:** implement fallback mode resolution for AI agent ([285357c](https://github.com/replycleverly/replycleverly-dashboard/commit/285357cdee54362cf3e4b696597f51ac1e75a1be))
* **file-chunks-panel:** enhance content editing and management features ([346ba6c](https://github.com/replycleverly/replycleverly-dashboard/commit/346ba6ca16491e70bb58619f88235b3831ba4088))
* **gemini-answer.ts:** Add data_collection_config and known customer details to generateAnswer for enhanced context ([1868f48](https://github.com/replycleverly/replycleverly-dashboard/commit/1868f4884414e9f02d90cb57ea70bb7ef26b903a))
* **gemini-prompts.ts:** Add known customer details to buildGeminiContextualSystemPrompt for enhanced context ([1b73413](https://github.com/replycleverly/replycleverly-dashboard/commit/1b73413a3d5fc77bbe40cf9d4d133cb314a3ad69))
* **gemini-templates.ts:** Implement customer data collection directives and known customer handling for enhanced user experience ([2f26581](https://github.com/replycleverly/replycleverly-dashboard/commit/2f265813ec380d1e28c47765630ba48e50dd507f))
* **gemini-templates:** sanitize tonePrompt for prompt injection vulnerabilities ([5f8b888](https://github.com/replycleverly/replycleverly-dashboard/commit/5f8b8885489c5f8c39b7a018131d5b398281864e))
* **gitignore:** add widget bundle directory to .gitignore ([6a96281](https://github.com/replycleverly/replycleverly-dashboard/commit/6a96281fbc2e0ce2631492c6dfac49530c645455))
* **integration_providers:** add authMode and authConfig fields to schema ([8aa725b](https://github.com/replycleverly/replycleverly-dashboard/commit/8aa725ba2c0b8b87246bcfee9c350e4e04000e5a))
* **integration_providers:** implement data-driven connect/auth mechanism ([4a1febe](https://github.com/replycleverly/replycleverly-dashboard/commit/4a1febe97d2cac010506a9f9e264774cc23356da))
* **integration_providers:** require appSecret and verifyToken for Meta connections ([a773af1](https://github.com/replycleverly/replycleverly-dashboard/commit/a773af160e185b018fc8e462bbc1e474ecc5d583))
* **integration-card:** update status handling to display auth errors and prompt reconnection ([b034773](https://github.com/replycleverly/replycleverly-dashboard/commit/b0347733d2a461e9c5acfa26ebf9d4c140f15053))
* **integrations:** add authError field to ChannelConnectionStatus for Nango authentication failures ([1c250ca](https://github.com/replycleverly/replycleverly-dashboard/commit/1c250ca276f56165a769fa2083ddeb84995c90ae))
* **integrations:** enhance connect spec with auth mode and config parsing ([3af9591](https://github.com/replycleverly/replycleverly-dashboard/commit/3af9591f8eae64d4412da2bbdfe227429eed2954))
* **integrations:** voice + payments coming soon; fix muted-text contrast ([234a2cc](https://github.com/replycleverly/replycleverly-dashboard/commit/234a2cce71436bbf5a325fc89ed0141e58cb85a4))
* **kb-shared:** add content type label formatting utility ([ec0d307](https://github.com/replycleverly/replycleverly-dashboard/commit/ec0d3079a9651f1900073847bf5d1b62573ab2b1))
* **knowledge-actions:** add actions for updating knowledge chunk content and content types ([52d4036](https://github.com/replycleverly/replycleverly-dashboard/commit/52d4036012b7d62b2a174eb392f3a71909e7f958))
* **knowledge-base-tabs:** add entitlements prop to LinksSection for enhanced access control ([f7285f5](https://github.com/replycleverly/replycleverly-dashboard/commit/f7285f509090fb2b0ac23ea4d818f1d7baf2b15c))
* **knowledge-base-tabs:** add onRowsChanged handler to refresh rows silently ([b38b331](https://github.com/replycleverly/replycleverly-dashboard/commit/b38b331afa993a9c48d162f50d397ee17214751b))
* **knowledge-chunks:** implement functions for updating chunk content and content types ([800ce23](https://github.com/replycleverly/replycleverly-dashboard/commit/800ce2314f8a34be5ba9e88532262582c7f59f21))
* **knowledge-cta:** add updateKnowledgeCtaAction for managing CTA updates ([74d40db](https://github.com/replycleverly/replycleverly-dashboard/commit/74d40db6542c6aba1d945da31a57f875af0502e7))
* **knowledge-cta:** enforce mandatory fields for add and update CTA functions ([d917be1](https://github.com/replycleverly/replycleverly-dashboard/commit/d917be11e275199d0f78568ee4d127eedbc94f64))
* **knowledge-queries:** add getTeamContentTypes function to retrieve team's content type vocabulary ([1765cb5](https://github.com/replycleverly/replycleverly-dashboard/commit/1765cb5b2bc30689e340e1bbe041009d82de206f))
* **links-section:** integrate FileChunksPanel and enhance link interaction ([4572d86](https://github.com/replycleverly/replycleverly-dashboard/commit/4572d86c5c1a9686d44c8373c592107ca7b73e15))
* **live-token:** Add fallbackResponse to POST request for improved no-answer handling ([579c10e](https://github.com/replycleverly/replycleverly-dashboard/commit/579c10e83ca8212e37cbceb6184419671065c525))
* **meta-oauth:** implement Meta Graph API token derivation for Nango Auth flow ([91fbf23](https://github.com/replycleverly/replycleverly-dashboard/commit/91fbf237516bb98eeff223ca463c51eb969a7d88))
* **migrations:** seed AI Tone-of-Voice catalog and backfill agent runtime config ([1a8d908](https://github.com/replycleverly/replycleverly-dashboard/commit/1a8d9084c18d97036efbe2937b3ef042e8594550))
* **nango-auth:** add migration for Nango OAuth integration in channel connections ([20f024e](https://github.com/replycleverly/replycleverly-dashboard/commit/20f024e2119257b720347235ca210c5c57903c7f))
* **nango-connect:** implement Nango OAuth connection flow for Meta channels ([d7abb44](https://github.com/replycleverly/replycleverly-dashboard/commit/d7abb443420fceafc7289405a1b227b39f1c984b))
* **nango-mirror:** add error tracking and handling for Nango authentication failures ([de07d1a](https://github.com/replycleverly/replycleverly-dashboard/commit/de07d1a05bc5ac88bb2fbcf85b5e826de81d5097))
* **nango-mirror:** implement shared logic for mirroring Nango tokens into Vault ([f2ba2fc](https://github.com/replycleverly/replycleverly-dashboard/commit/f2ba2fc508ff813109ac7a0d30b4b71a5a5af00a))
* **nango-webhook:** enhance auth handling by adding error tracking for failed connections ([2beb113](https://github.com/replycleverly/replycleverly-dashboard/commit/2beb113faeaad0ea9a773653c7d5c65c8596ff33))
* **nango:** add schema for finalizing Nango-OAuth channel connections ([3c8b437](https://github.com/replycleverly/replycleverly-dashboard/commit/3c8b437ae28e627c3cb5d03c1b698bbac6eea2ed))
* **nango:** implement Nango Cloud REST client for OAuth integration ([5df26f9](https://github.com/replycleverly/replycleverly-dashboard/commit/5df26f9cddc8f31683bc427317820a6abf7715e7))
* **package:** add widget build and deploy scripts, and update esbuild dependency ([dfd9627](https://github.com/replycleverly/replycleverly-dashboard/commit/dfd962796841e138e9584a52aef21379c3304989))
* **prompt-builder:** Add fallbackResponse to BuildSystemPromptInput for unified no-answer message handling ([328d3f7](https://github.com/replycleverly/replycleverly-dashboard/commit/328d3f7973f1beba217b16991c3a2dff661e073c))
* publish widget frame.html to R2 CDN alongside script.js ([e794756](https://github.com/replycleverly/replycleverly-dashboard/commit/e7947564808e2d2d9915f10c2b56e1c130e1e9a8))
* **readme:** add README for Nango Auth-only chat channels integration ([5ac725a](https://github.com/replycleverly/replycleverly-dashboard/commit/5ac725a91d78253e3265a9bccd99d78d042b8158))
* **schemas:** Remove noAnswerMessage from escalation config to centralize handling in teams.fallback_response ([44f8660](https://github.com/replycleverly/replycleverly-dashboard/commit/44f86604a3a2b2396a57e114e6a34173357b2ba0))
* **step-deployment:** replace teamId with widgetToken and update embed snippet ([42cea4f](https://github.com/replycleverly/replycleverly-dashboard/commit/42cea4f9819b789afee250b75daa6cf6f46c132b))
* **team-metadata-do.ts:** Add data_collection_config to TeamMetadataDO for customer data collection ([8812c4e](https://github.com/replycleverly/replycleverly-dashboard/commit/8812c4ea11f9dd72e26f9132a92dc6515f2e34bc))
* **ticket-fields:** migrate ticket field configuration to dedicated column and update related logic ([44303f6](https://github.com/replycleverly/replycleverly-dashboard/commit/44303f67bbedc0e77189e29b924b8e58ba4bc89a))
* **ticketing:** add optional source field to CreateSupportTicketInput type ([57f98e8](https://github.com/replycleverly/replycleverly-dashboard/commit/57f98e8ca8526b5a8499072ff2e9de4cf056b09d))
* **tickets:** add email-based ticket CSAT (config, status columns, capture) ([cb29762](https://github.com/replycleverly/replycleverly-dashboard/commit/cb297627e4ee5f12af1fcdb1a6aafb9d72c909a9))
* **tickets:** tenant-configurable CSAT rating style + email confirm step ([2c765e6](https://github.com/replycleverly/replycleverly-dashboard/commit/2c765e65b6fd7606695ac69cc3f3f4f034ce2af1))
* **webhook:** implement Nango webhook receiver for OAuth token management ([efb5ddf](https://github.com/replycleverly/replycleverly-dashboard/commit/efb5ddfd35e7badd02855a43f81adbad95ea2354))
* **whatsapp:** one-click onboarding via Dualhook (Phase B) ([3b6317b](https://github.com/replycleverly/replycleverly-dashboard/commit/3b6317b573f808cbb0d69104912ce69cc6cd73cd))
* **whatsapp:** one-click onboarding via Dualhook (Phases A + B) ([87e87e5](https://github.com/replycleverly/replycleverly-dashboard/commit/87e87e5524af6dbcde8de76d09c36f9914bbacc8))
* **whatsapp:** provisioning-backend columns + worker plumbing (Phase A) ([e36e566](https://github.com/replycleverly/replycleverly-dashboard/commit/e36e566ccc227214e1bffed20fff261ebaa5d291))
* **widget:** add build script for embeddable chat widget with esbuild ([9c49b6b](https://github.com/replycleverly/replycleverly-dashboard/commit/9c49b6b2cb92ee443d1a2d51b5ed4ab4c347cf2c))
* **workflow:** add deploy script for embeddable chat widget to Cloudflare R2 ([90e0980](https://github.com/replycleverly/replycleverly-dashboard/commit/90e098090ec9b03ec1bb82ff5714b457811c3a45))
* **wrangler:** update META_APP_SECRET and META_VERIFY_TOKEN descriptions for clarity ([7a28d21](https://github.com/replycleverly/replycleverly-dashboard/commit/7a28d2191e5438ab8ae3f59d4c9244716d53397b))


### Bug Fixes

* **agent-wait-timeout:** allow customizable source for support tickets ([32767df](https://github.com/replycleverly/replycleverly-dashboard/commit/32767df45dfd6ca3c95081764829c655e20b545c))
* **ai-agent:** update poweredByConfig URL to prevent incorrect linking ([c2b7f25](https://github.com/replycleverly/replycleverly-dashboard/commit/c2b7f25893165aab755000744e831c09dc114670))
* **answer-engine:** improve content retrieval logic by treating content type as a hint and ensuring fallback to semantic search ([bb73de4](https://github.com/replycleverly/replycleverly-dashboard/commit/bb73de488e697c31c524eb1792e25a26413da1bf))
* **ci:** normalize deploy environment name to lowercase ([36f2709](https://github.com/replycleverly/replycleverly-dashboard/commit/36f27099194789df91aa0140143cae7453833bd7))
* **docs:** correct file path reference in hex color rules comment ([72dfb3e](https://github.com/replycleverly/replycleverly-dashboard/commit/72dfb3eeb75e46db893fe13d550aed3a2cf6adaa))
* **file_kind_handler:** update default content type to 'faq' for validation consistency ([d60bc5d](https://github.com/replycleverly/replycleverly-dashboard/commit/d60bc5d7ca913a0a6762f236f542bc10d6447bce))
* **gemini_extractor:** update default content type to 'faq' for consistency with knowledge document classification ([ae793c3](https://github.com/replycleverly/replycleverly-dashboard/commit/ae793c3c1c3e25d007a304d01e1a19fb402d6a3b))
* **gemini.ts:** Update generation model in GEMINI_CONFIG to 'gemini-3.5-flash-lite' ([0776582](https://github.com/replycleverly/replycleverly-dashboard/commit/077658202138df786d9501aa85e5aaf1447313da))
* **nango:** correct comment for fallback behavior in provider config resolution ([da7ffd5](https://github.com/replycleverly/replycleverly-dashboard/commit/da7ffd55c41d5998e38370535a707b3dd56b697d))
* **nango:** enable pointer events for Nango Connect UI iframe ([31aa0e4](https://github.com/replycleverly/replycleverly-dashboard/commit/31aa0e4d0df357b3bd820dae05f72144f89bf60d))
* **nango:** update comment for provider config key precedence ([3320551](https://github.com/replycleverly/replycleverly-dashboard/commit/3320551a73c49a5c6b002926fa2b78162ba82638))
* **storage:** append cache-buster to logo URL for branding logo uploads ([b62b6d6](https://github.com/replycleverly/replycleverly-dashboard/commit/b62b6d66eb7d37b386beb691bb860597b1115c4a))
* **supabase_db:** update default extracted content type to 'faq' for consistency with recent changes ([f09a1ef](https://github.com/replycleverly/replycleverly-dashboard/commit/f09a1efbf386b115121241cd68d959d50f4130d9))
* **ui:** make Dialog and AlertDialog content scrollable on small viewports ([e898e6d](https://github.com/replycleverly/replycleverly-dashboard/commit/e898e6df8c1ebc970d5dcaa6d2e1a8066d111f3b))


### Code Refactoring

* **agent-widget:** remove instructions from lead capture props ([91791de](https://github.com/replycleverly/replycleverly-dashboard/commit/91791de3bdf429b3bcc577d2312c8735ad9260e2))
* **ai-agent-wizard:** remove data collection instructions for simplification ([30a20ec](https://github.com/replycleverly/replycleverly-dashboard/commit/30a20ec4b3cf10a39ea974f0e3a0a69f937a1258))
* **ai-agent-wizard:** simplify no-answer behavior documentation ([33e08d3](https://github.com/replycleverly/replycleverly-dashboard/commit/33e08d31b536e9c4c7bb60cdd30b7933f185ccfa))
* **ai-agent:** add tonePrompt field to agent runtime config ([363b513](https://github.com/replycleverly/replycleverly-dashboard/commit/363b51308e873831e68f61c0d962330957f096ca))
* **ai-agent:** add tonePrompt field to agent runtime config schema ([d2b765a](https://github.com/replycleverly/replycleverly-dashboard/commit/d2b765a8e0757890aa71fb80de98051621753529))
* **ai-agent:** enhance widget color validation with dedicated hex color functions ([45a4330](https://github.com/replycleverly/replycleverly-dashboard/commit/45a4330ff8d26f939b5c9f6e45529ebedea59931))
* **ai-agent:** further clarify no-answer behavior in runtime config ([5eaedd4](https://github.com/replycleverly/replycleverly-dashboard/commit/5eaedd47409344ba605d94d578e89e41c1ad01eb))
* **ai-agent:** implement relative avatar URL handling and confirmation dialog ([845134b](https://github.com/replycleverly/replycleverly-dashboard/commit/845134bdf458e7ba04afcf3d8b19189b91cfe613))
* **ai-agent:** integrate ColorField component for color inputs in StepAppearance ([dd074b8](https://github.com/replycleverly/replycleverly-dashboard/commit/dd074b88356df172d17f20cc2cad610a19b67b3b))
* **ai-agent:** integrate tone catalog loading and selection into wizard ([6c8140a](https://github.com/replycleverly/replycleverly-dashboard/commit/6c8140ae6e74e773c941d8e3d130efbda4070a93))
* **ai-agent:** introduce dedicated behaviour configuration for AI agent ([5eabd18](https://github.com/replycleverly/replycleverly-dashboard/commit/5eabd186e20da6a7be100ec0720a3bf7531dea8c))
* **ai-agent:** migrate AI persona name to widget appearance configuration ([573ba21](https://github.com/replycleverly/replycleverly-dashboard/commit/573ba211bb2f14d8dbef1c1d5401fe7d416a2a84))
* **ai-agent:** remove core behaviour rules and upsell logic from wizard ([8b7b64a](https://github.com/replycleverly/replycleverly-dashboard/commit/8b7b64a34f02b61cec861c4c181bc06e10aea7fd))
* **ai-agent:** remove escalation configuration from mergeRuntimeConfig ([7a15e3a](https://github.com/replycleverly/replycleverly-dashboard/commit/7a15e3aa2ac008eefd8943c1d784aed4df494b9b))
* **ai-agent:** remove escalation configuration from runtime settings ([0e96b6d](https://github.com/replycleverly/replycleverly-dashboard/commit/0e96b6df300a8557ecf90376747d6bb09e0c9246))
* **ai-agent:** remove unused appearance saving logic from AiAgentWizard ([7da4b94](https://github.com/replycleverly/replycleverly-dashboard/commit/7da4b9448befdbaf2aa27c7c8e4150653cd352ea))
* **ai-agent:** remove unused save logic from StepAppearance component ([3c5747e](https://github.com/replycleverly/replycleverly-dashboard/commit/3c5747ee9fb52d46587fe83a8e1048b18e86a929))
* **ai-agent:** remove WidgetAppearanceSection component ([417ea02](https://github.com/replycleverly/replycleverly-dashboard/commit/417ea02873bb7b2068bd3d1523a25209ea9384d2))
* **ai-agent:** replace hardcoded font options with dynamic font options array ([e2b9ab0](https://github.com/replycleverly/replycleverly-dashboard/commit/e2b9ab059670b3ee272d865a1aaf446ed267c21d))
* **ai-agent:** update fontFamily schema to use WIDGET_FONT_OPTIONS ([f7f4a6d](https://github.com/replycleverly/replycleverly-dashboard/commit/f7f4a6d7ba41dfe9820e364e5545c4ab4fb8f0e2))
* **ai-agent:** update runtime config schema to clarify no-answer behavior ([5a34f4f](https://github.com/replycleverly/replycleverly-dashboard/commit/5a34f4f2772d92253abb922b2ae0f42b0de5af2e))
* **ai-agent:** update tone selection to use data-driven options ([16ee5cf](https://github.com/replycleverly/replycleverly-dashboard/commit/16ee5cfbc2478587260db6abd249f44ad8d63886))
* **ai-agent:** update widget font handling to use default and normalization ([ab204a9](https://github.com/replycleverly/replycleverly-dashboard/commit/ab204a9bbe58504e82061638e55dbf8658e79281))
* **ai-answer:** implement data collection guard for greeting turns ([73704eb](https://github.com/replycleverly/replycleverly-dashboard/commit/73704ebaf72a99e27d5141db2fa8e69e91ba9729))
* **ai-setup:** rename toneInstruction to tonePrompt in prompt builder ([0219c80](https://github.com/replycleverly/replycleverly-dashboard/commit/0219c80d0ba231833077360e30d55cd0bdd76836))
* **channel-webhook:** update provider list documentation for OAuth integration ([70a2bd2](https://github.com/replycleverly/replycleverly-dashboard/commit/70a2bd276d5c3f8c8632097d94fa6013e6fa6519))
* **channels:** replace nangoProviderConfigKey with resolveNangoProviderConfigKey ([4e3901f](https://github.com/replycleverly/replycleverly-dashboard/commit/4e3901ff399cd430d2197a21b095910875f45970))
* **chat-room.ts:** Clean up imports and improve readability of async methods ([753d161](https://github.com/replycleverly/replycleverly-dashboard/commit/753d161350ece5c21dbf887ec22177c7005ee621))
* **chat-room:** implement data collection ask handling for greeting turns ([ca09c1f](https://github.com/replycleverly/replycleverly-dashboard/commit/ca09c1f67166236a5af1c204dd2946362d601c27))
* **data-collection:** default custom field types to "text" for legacy compatibility ([b55720f](https://github.com/replycleverly/replycleverly-dashboard/commit/b55720ffa4eb8cc67380b143c9509d37bba9d344))
* **data-collection:** define expected answer types for custom fields ([9a78346](https://github.com/replycleverly/replycleverly-dashboard/commit/9a78346448c9999464aa19b7048a863bc079e5ff))
* **data-collection:** enhance data collection logic with type handling and clarity ([a6d1e13](https://github.com/replycleverly/replycleverly-dashboard/commit/a6d1e13694036d64313e3a7a63a0df7ec24a3ca0))
* **data-collection:** enhance data collection prompts with answer type hints ([b6a2921](https://github.com/replycleverly/replycleverly-dashboard/commit/b6a2921b3bc6e644c6c63bc1d6832859d5d37d01))
* **data-collection:** integrate expected answer type into data collection schema ([0886395](https://github.com/replycleverly/replycleverly-dashboard/commit/0886395b6cbd9833b82650ca6006b88fbfd7d55c))
* **data-collection:** introduce expected answer type selection for custom fields ([5d3b5b8](https://github.com/replycleverly/replycleverly-dashboard/commit/5d3b5b8369813911b89d773ad02f13d03933844c))
* **data-collection:** update custom field row layout and styles ([2807c03](https://github.com/replycleverly/replycleverly-dashboard/commit/2807c0396ec1aabb69a5c08c04d9eae5ee6d5b9b))
* **escalation-detector:** update comments for content type classification ([1f67c68](https://github.com/replycleverly/replycleverly-dashboard/commit/1f67c6824ac14b22178821bf44b4bf6a5d7c9493))
* **gemini-templates:** replace static tone instructions with dynamic tonePrompt ([b61e63b](https://github.com/replycleverly/replycleverly-dashboard/commit/b61e63bbc9d2338d3c05edbf78a23069da8e74d9))
* **index.ts:** Update documentation and export generateChatReply from answer-engine ([6e8f894](https://github.com/replycleverly/replycleverly-dashboard/commit/6e8f8942e62ed158a30349777cca76060984deaa))
* **integrations:** rename OAuth spec type and enhance target noun handling ([b9b8270](https://github.com/replycleverly/replycleverly-dashboard/commit/b9b8270bd30f593efa800110218af43bf60d2f16))
* **integrations:** update channel connection logic for OAuth and Dualhook ([fa7c3d5](https://github.com/replycleverly/replycleverly-dashboard/commit/fa7c3d57182ef9af70b4d1a5b30604eeda01b71b))
* rename R2_ENDPOINT_URL to R2_S3_ENDPOINT_URL ([e29ace4](https://github.com/replycleverly/replycleverly-dashboard/commit/e29ace4586a646612a378d9df481128bbb9ceec6))
* **route.ts:** Replace generateChatReply with fetchWorkerAnswer and improve error handling ([a1fa426](https://github.com/replycleverly/replycleverly-dashboard/commit/a1fa4262943868534a567576845a7a70e924a121))
* **route.ts:** Update routing description to clarify AI assistant functionality and source ([735deaa](https://github.com/replycleverly/replycleverly-dashboard/commit/735deaa0b153792997165e6a5cbcc8422906e079))
* **schema:** update default extracted content type to 'faq' for clarity and consistency ([f107382](https://github.com/replycleverly/replycleverly-dashboard/commit/f107382e0e09189517bbb75154df0aae21beb3e1))
* **teams-email-templates:** update comments for production database status ([258ccf0](https://github.com/replycleverly/replycleverly-dashboard/commit/258ccf052eebb2fc21cebf25d54693713cdcf58c))
* **types:** clarify default extracted content type in comments ([3f5634b](https://github.com/replycleverly/replycleverly-dashboard/commit/3f5634bcf98edf534f92749a8fff68f22bdbe1bf))
* unify R2 credential env var names ([65be32c](https://github.com/replycleverly/replycleverly-dashboard/commit/65be32cc3b4d8798066007bcf8634a592c8f0f17))


### Documentation

* **embedded_signup:** add Tech Provider runbook and App Review playbook ([d5dcbf5](https://github.com/replycleverly/replycleverly-dashboard/commit/d5dcbf5dba116f5448b24fe5dbf79f46fab7df63))
* **env.example:** clarify webhook signature verification process for Nango and Meta connections ([b3f23a6](https://github.com/replycleverly/replycleverly-dashboard/commit/b3f23a6f9efc1b511054b7d6d5b051a998d09a88))
* **escalation-detector:** clarify content type selection guidelines for improved accuracy in customer inquiries ([f6748e5](https://github.com/replycleverly/replycleverly-dashboard/commit/f6748e58e9018878893c56a47143ea651c070f3a))
* **gemini-prompts:** refine customer interaction guidelines to avoid system blame and improve response clarity ([05fbe1a](https://github.com/replycleverly/replycleverly-dashboard/commit/05fbe1a52d203b9a1cbc58b1447d6e2a9456692e))
* **gemini-templates:** enhance response guidelines to specify conditions for technology inquiries and improve clarity on deflection strategies ([fafc8b0](https://github.com/replycleverly/replycleverly-dashboard/commit/fafc8b077d534587b8d5bbfe5e1ade1e0ffa16a5))
* **README:** clarify Meta app secret and verify token usage for webhook verification ([ef6a202](https://github.com/replycleverly/replycleverly-dashboard/commit/ef6a2020d5b141bed18efb5a59008eb647d325fe))
* **readme:** update Nango webhook handling details and clarify auth event behaviors ([15e60b8](https://github.com/replycleverly/replycleverly-dashboard/commit/15e60b8e7e7410f74c49889e05acf4764f55155b))
* require Conventional Commits for release-please ([74aaf60](https://github.com/replycleverly/replycleverly-dashboard/commit/74aaf606e0794de07e4f202692bf7c3aa0c2f775))
* **whatsapp:** Dualhook integration plan, implementation map, runbook ([53c1991](https://github.com/replycleverly/replycleverly-dashboard/commit/53c19911a7b1e83174f8ff55b302d1d5f559a47f))


### Continuous Integration

* add release-please for automated releases ([e7e1536](https://github.com/replycleverly/replycleverly-dashboard/commit/e7e1536e015609f18c06aba21387d26fb1908b99))
* resolve R2_BUCKET_NAME from vars instead of secrets ([6daf4c5](https://github.com/replycleverly/replycleverly-dashboard/commit/6daf4c5bc2b8b278c02cdbea7e9e84e03e0b7396))
* resolve R2_ENDPOINT_URL from vars instead of secrets ([9856282](https://github.com/replycleverly/replycleverly-dashboard/commit/9856282b215e394ce21cdfa7bbd390fbb39f5c2a))
