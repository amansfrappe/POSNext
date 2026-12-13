import frappe
from frappe.tests.utils import FrappeTestCase


class TestWorkspace(FrappeTestCase):
	def test_workspace_is_app_owned_after_sync(self):
		workspace = frappe.get_doc("Workspace", "POSNext")
		self.assertTrue(workspace.standard)
		self.assertEqual(workspace.module, "POS Next")
