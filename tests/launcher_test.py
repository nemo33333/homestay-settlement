import contextlib
import importlib.util
import io
from pathlib import Path
import tempfile
import threading
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('server',Path(__file__).resolve().parents[1]/'server.py')
server = importlib.util.module_from_spec(spec)
spec.loader.exec_module(server)


class LauncherTest(unittest.TestCase):
    def test_relaunch_uses_same_database_and_never_opens_other_folder(self):
        with tempfile.TemporaryDirectory() as directory:
            books = server.Books(Path(directory)/'original')
            http = server.ThreadingHTTPServer(('127.0.0.1',0),server.handler(None,0))
            port = http.server_address[1]
            http.RequestHandlerClass = server.handler(books,port)
            thread = threading.Thread(target=http.serve_forever,daemon=True);thread.start()
            try:
                with contextlib.redirect_stdout(io.StringIO()) as output, patch.object(server.webbrowser,'open') as browser:
                    self.assertEqual(server.main(['--port',str(port),'--data-dir',str(books.directory)]),0)
                    browser.assert_called_once_with(f'http://127.0.0.1:{port}/')
                self.assertIn('already running',output.getvalue())
                self.assertEqual(books.read()['revision'],0)
                self.assertEqual(len(list(books.backups.glob('*'))),0)
                other = Path(directory)/'other'
                with contextlib.redirect_stdout(io.StringIO()) as output, patch.object(server.webbrowser,'open') as browser:
                    self.assertEqual(server.main(['--port',str(port),'--data-dir',str(other)]),1)
                    browser.assert_not_called()
                self.assertIn('Another HomeStay folder',output.getvalue())
                self.assertFalse(other.exists())
                with contextlib.redirect_stdout(io.StringIO()),patch.object(server.webbrowser,'open') as browser:
                    self.assertEqual(server.main(['--no-browser','--port',str(port),'--data-dir',str(books.directory)]),0)
                    browser.assert_not_called()
            finally:
                http.shutdown();http.server_close();thread.join()

    def test_unknown_service_is_left_alone(self):
        class Unknown(server.BaseHTTPRequestHandler):
            def do_GET(self):self.send_error(404)
            def log_message(self,*_args):pass
        with tempfile.TemporaryDirectory() as directory:
            http = server.ThreadingHTTPServer(('127.0.0.1',0),Unknown)
            thread = threading.Thread(target=http.serve_forever,daemon=True);thread.start()
            try:
                target=Path(directory)/'must-not-be-created'
                with contextlib.redirect_stdout(io.StringIO()) as output,patch.object(server.webbrowser,'open') as browser:
                    self.assertEqual(server.main(['--port',str(http.server_address[1]),'--data-dir',str(target)]),1)
                    browser.assert_not_called()
                self.assertIn('already in use',output.getvalue())
                self.assertFalse(target.exists())
            finally:
                http.shutdown();http.server_close();thread.join()


if __name__ == '__main__':unittest.main()
