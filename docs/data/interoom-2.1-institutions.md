# Interoom 2.1 institution review batch

The CSV has 100 candidate campuses in 35 countries and territories, including 93 schools and seven university campuses. The source URL for each row points to an IB World School profile, an institution's campus page, or a government directory. Campus cities use the actual municipality where the source distinguishes it from the nearest hub.

- 49 rows include proposed pins from the map on the cited IB profile. Compare each pin with the institution's current directions before approving it, especially for schools with multiple campuses.
- 51 rows include an address or city source and leave coordinates blank. Some IB maps place different schools at identical city-level points, including entries in Dubai and Abu Dhabi. The IB point for the International School of Berne is also inconsistent with the Gümligen address. None of those points are in the CSV.
- A read-only check on December 6 compared normalized names by country and institution kind against the hosted catalog and found no matches. Check potential aliases and new submissions during each import preview.

In Admin → Institution locations → Import CSV, preview this file, review any skipped rows, then import. The existing importer creates private pending records. Review and approve campuses individually when the location is supported. Approval enables the public Globe point. Campus community setup and student visibility are controlled separately.

This file contains no student data. The automated test imports all 100 rows into isolated PostgreSQL, confirms that pending records are private, and approves one disposable copy to verify its exact Globe point. No hosted rows were imported or published during preparation.

## Hosted catalog update — December 12, 2026

The 100 candidate records from this CSV were imported to production as **pending** institution records after a duplicate/field validation pass (100 accepted, zero duplicates). The source CSV's three stray HTML `<span>` wrappers were removed from institution names.

After cross-checking the IB map-pins against current official institution addresses, 10 proposed campuses were reviewed and published as verified school locations:

| Institution | Official address or campus reference |
| --- | --- |
| AMADEUS International School Vienna | https://amadeus-vienna.com/ |
| Danube International School Vienna | https://www.danubeschool.com/contact |
| Linz International School Auhof | https://lisa.europagym.at/contact/ |
| Collège du Léman | https://www.nordangliaeducation.com/college-du-leman/contact-us |
| Bavarian International School Haimhausen | https://www.bis-school.com/admissions/contacts |
| Frankfurt International School Oberursel | https://www.fis.edu/about/our-campuses/fis-oberursel |
| German International School Sydney | https://www.germanschoolsydney.com/en/contact-us |
| Dulwich College (Singapore) | https://singapore.dulwich.org/contact |
| German European School Singapore | https://www.gess.edu.sg/en |
| American School of Brasilia | https://www.eabdf.br/inquire |

For each of these, the existing proposal's coordinates originated in the associated IB School profile; its campus/city was checked against the institution's official address. **The remaining 90 records remain pending and not publicly mapped.** Do not automatically publish all remaining points; verify campus coordinates and aliases individually. The original 12 records and student records were preserved. A pending record is not evidence that the school participates in Interoom.

## Individual checks on December 12, 2026

The following three pending coordinates match the map fields in the respective IB records. The schools’ own sites confirm the campus addresses. The table records a source review only. Publication still goes through the existing institution review screen. A campus pin carries no claim of partnership.

| School and address source | IB school record | Latitude | Longitude |
| --- | --- | ---: | ---: |
| [International Christian School of Vienna](https://www.icsv.at/), Wagramer Strasse 175 / Panethgasse 6a, 1220 Vienna | [050221](https://www.ibo.org/school/050221/) | 48.2584386 | 16.4487531 |
| [Antwerp International School](https://www.ais-antwerp.be/), Veltwijcklaan 180, 2180 Antwerp (Ekeren) | [000051](https://www.ibo.org/school/000051/) | 51.283505 | 4.429648 |
| [International School of Brussels](https://www.isb.be/), Kattenberg 19, 1170 Brussels | [000050](https://www.ibo.org/school/000050/) | 50.793637 | 4.43128 |
