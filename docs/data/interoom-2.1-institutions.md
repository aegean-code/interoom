# Interoom 2.1 institution review batch

The CSV has 100 candidate campuses in 35 countries and territories, including 93 schools and seven university campuses. The source URL for each row points to an IB World School profile, an institution's campus page, or a government directory. Campus cities use the actual municipality where the source distinguishes it from the nearest hub.

- 49 rows include proposed pins from the map on the cited IB profile. Compare each pin with the institution's current directions before approving it, especially for schools with multiple campuses.
- 51 rows include an address or city source and leave coordinates blank. Some IB maps place different schools at identical city-level points, including entries in Dubai and Abu Dhabi. The IB point for the International School of Berne is also inconsistent with the Gümligen address. None of those points are in the CSV.
- A read-only check on December 6 compared normalized names by country and institution kind against the hosted catalog and found no matches. Check potential aliases and new submissions during each import preview.

In Admin → Institution locations → Import CSV, preview this file, review any skipped rows, then import. The existing importer creates private pending records. Review and approve campuses individually when the location is supported. Approval enables the public Globe point. Campus community setup and student visibility are controlled separately.

This file contains no student data. The automated test imports all 100 rows into isolated PostgreSQL, confirms that pending records are private, and approves one disposable copy to verify its exact Globe point. No hosted rows were imported or published during preparation.
