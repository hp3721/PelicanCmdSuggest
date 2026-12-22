"""Regression tests for Panel upgrades that preserve ZIP modification times."""
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
from zipfile import ZipFile

import package_release as release


class PanelUpgradeTest(unittest.TestCase):
    def test_php_timestamps_change_between_releases(self):
        name = 'pelican-cmd-suggest/src/NodeKeys.php'
        with tempfile.TemporaryDirectory() as tmp, patch.object(release, 'OUTPUT', Path(tmp)):
            for version, epoch, expected in [
                ('2.0.0', '1735689600', (2025, 1, 1, 0, 0, 0)),
                ('2.0.1', '1735776000', (2025, 1, 2, 0, 0, 0)),
            ]:
                with patch.object(release, 'VERSION', version), patch.dict(os.environ, SOURCE_DATE_EPOCH=epoch):
                    path = release.archive('panel', [(name, version.encode())])
                with ZipFile(path) as archive:
                    self.assertEqual(archive.getinfo(name).date_time, expected)
