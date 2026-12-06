Preamble written by the author, kept as is.

<!-- start title -->

# <img src=".github/ghadocs/branding.svg" width="60px" align="center" alt="branding<icon:book-open color:yellow>" /> GitHub Action: Golden Fixture Action

<!-- end title -->

<!-- start badges -->

<a href="https://github.com/golden-owner/golden-repo/releases/latest"><img src="https://img.shields.io/github/v/release/golden-owner/golden-repo?display_name=tag&amp;sort=semver&amp;logo=github&amp;style=flat-square" alt="Release by tag" /></a><a href="https://github.com/golden-owner/golden-repo/releases/latest"><img src="https://img.shields.io/github/release-date/golden-owner/golden-repo?display_name=tag&amp;sort=semver&amp;logo=github&amp;style=flat-square" alt="Release by date" /></a><img src="https://img.shields.io/github/last-commit/golden-owner/golden-repo?logo=github&amp;style=flat-square" alt="Commit" /><a href="https://github.com/golden-owner/golden-repo/issues"><img src="https://img.shields.io/github/issues/golden-owner/golden-repo?logo=github&amp;style=flat-square" alt="Open Issues" /></a><img src="https://img.shields.io/github/downloads/golden-owner/golden-repo/total?logo=github&amp;style=flat-square" alt="Downloads" />

<!-- end badges -->

<!-- start description -->

A fixture action that exercises every generated README section.

<!-- end description -->

<!-- start contents -->

## Table of Contents

- [Why](#why)
- [Usage](#usage)
- [Inputs](#inputs)
- [Outputs](#outputs)
- [License](#license)

<!-- end contents -->

## Why

Author prose   with   odd spacing that is not ours to touch.

<!-- start branding -->

<img src=".github/ghadocs/branding.svg" width="15%" align="center" alt="branding<icon:book-open color:yellow>" />

<!-- end branding -->

## Usage

<!-- start usage -->

```yaml
- uses: golden-owner/golden-repo@v1.2.3
  with:
    # Description: Token used to authenticate, with a | pipe in it.
    #
    token: ""

    # Description: Operating mode. Second line of the description.
    #
    # Default: fast
    mode: ""

    # Description: Enable verbose logging.
    #
    # Default: false
    verbose: ""
```

<!-- end usage -->

## Inputs

<!-- start inputs -->

| **Input**                   | **Description**                                      | **Default**        | **Required** |
| --------------------------- | ---------------------------------------------------- | ------------------ | ------------ |
| <b><code>token</code></b>   | Token used to authenticate, with a \| pipe in it.    |                    | **true**     |
| <b><code>mode</code></b>    | Operating mode.<br />Second line of the description. | <code>fast</code>  | **false**    |
| <b><code>verbose</code></b> | Enable verbose logging.                              | <code>false</code> | **false**    |

<!-- end inputs -->

## Outputs

<!-- start outputs -->

| **Output**                      | **Description**              | **Value** |
| ------------------------------- | ---------------------------- | --------- |
| <b><code>result</code></b>      | The result of the run        |           |
| <b><code>report-path</code></b> | Path to the generated report |           |

<!-- end outputs -->

## License

Closing text by the author.
