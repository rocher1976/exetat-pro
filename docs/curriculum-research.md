# What public documents say about the DRC curriculum (December 2026)

**Short answer.** UN websites describe the system but don't publish the official subject programmes (syllabi). Those come from the ministry's curriculum directorate, DIPROMAD (EPST). The demo curriculum's *structure* now follows what these documents describe. Its objectives and coefficients remain fictional.

## Structure

| Finding | Source |
|---|---|
| Since the 2018 school year, the first two secondary years became the 7th and 8th years of basic education: the *cycle terminal de l'éducation de base* (CTEB), making an 8-year basic cycle. | Cadre stratégique pour l'enseignement secondaire (PEQPESU), pp. 10, 14, 38 |
| The humanités (2nd cycle) have sections: scientifique, littéraire, pédagogique, technique (sub-options such as agricole, artistique, industrielle, commerciale). The strategy plans to steer students toward science and technical sections. | idem, pp. 15, 25, 52–53 |
| The Examen d'État has 34 options. | idem, p. 51 |
| Option offer is thin: 44% of secondary schools offer a single option, and 60.8% of those offer only Pédagogie. | idem, pp. 26–27 |
| Biologie-chimie and math-physique (named in our brief) do not appear in the parts of these documents we could read. | — |

## How the new programmes are organised (7e–8e EB, science and mathematics)

From the 2018 UNESCO-IBE working paper (IBE/2018/WP/CD/24):

- There are three programmes, all dated 2016: Mathematics; Physical Science, Technology and ICT; Life and Earth Sciences. After pre-validation they were split into **one document per year**.
- Each programme has:
  - entrance and exit profiles
  - **essential knowledge** classified by type (notions, classes, relationships, techniques, methods, strategies, systems)
  - **competences**, built through **families of learning situations** of increasing complexity
  - tables of learning activities
  - assessment suggestions
- The approach is the *approche par les situations* (Cadre stratégique, p. 64). The sciences were reformed first; other subjects came later (p. 63).

## How that maps onto EXETAT's curriculum model (no schema change needed)

| Official programme | EXETAT node | Notes |
|---|---|---|
| Programme (discipline, year) | `subject` + `unit.level` = `7EB` / `8EB` | one unit per competence, tagged with its year |
| Compétence | `unit` | |
| Famille de situations | `topic` | |
| Savoir essentiel | `objective` | type (notion, technique, méthode…) in `meta.knowledgeType`; the programme's own code in `meta.officialCode` |
| Example situations | `resources` (kind `worked_example`) linked to objectives | |
| Entrance / exit profile | `description` of the subject or unit | |

Questions keep linking to objectives (savoirs essentiels), so "Revoir cette notion" and the class reports work unchanged.

## What the demo now uses

- **Levels:** 7e EB, 8e EB, 1re to 4e Humanités.
- **Sections:** scientifique (with the biologie-chimie and math-physique options from the brief), littéraire, pédagogique, and technique (option commerciale).
- **Coefficients:** for the new sections, every coefficient is set to 1, meaning "not known". The older science options keep their demo values.
- **Labels:** everything stays labelled `[DÉMO]`.

## Still needed from official sources

- The current programmes per subject, option and year.
- Coefficients per option.
- The list of the 34 Examen d'État options.
- Exam blueprints.

## Sources

- [UNESCO-IBE (2018), *A pre-validating process for new programmes of study within the science subject area for the final cycle of basic education in the DRC*, IBE/2018/WP/CD/24](https://unesdoc.unesco.org/ark:/48223/pf0000265990)
- [EPST / PEQPESU, *Cadre stratégique pour l'enseignement secondaire*, IIEP-UNESCO Planipolis](https://planipolis.iiep.unesco.org/sites/default/files/ressources/congo_dr_cadre-strategique-enseignement-secondaire-rdc-rapport-final-peqpesu.pdf)
- [UNESCO-IBE, *World Data on Education, 6th ed. 2006/07: DR Congo*](https://webarchive.unesco.org/web/20160810124912/http://www.ibe.unesco.org/sites/default/files/Democratic_Republic_of_the_Congo.pdf)
