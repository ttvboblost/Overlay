# Validação local do Bob Lost Studio

Com Python 3.10+ e o ADB do Android SDK no PATH, abra o Studio no celular e autorize a conexão USB apenas em um computador confiável. Na pasta validacao, execute uma vez por celular em terminais separados. Substitua SERIAL pelo identificador local mostrado em adb devices. Use arquivos diferentes.

    python device-check.py telefone1.csv --serial SERIAL --amostras 61 --intervalo 60

Uma amostra sem as opções de duração permite conferir permissões antes e depois de negá-las ou concedê-las. Para encerrar antes, use Ctrl+C. Desative a depuração USB ao terminar. O script não instala, altera permissões, grava mídia ou transmite dados. O arquivo é local e não inclui o serial. Mantenha os dados privados.

- Uma célula vazia significa dado indisponível. Confira conexão e instalação. Um PID diferente indica mudança de processo e pode ser normal ao reiniciar ou mudar permissões. Não comprova falha.
- Divida a temperatura da bateria por dez para obter °C. Calcule a carga percentual como 100 × nível / escala. Compare o PSS em KB com as mesmas telas abertas, anotando se o USB carrega a bateria.
- Anote os segundos de cada troca de entrada, orientação, reconexão e retomada. No início e no fim, confira a sincronização de uma palma visível na gravação autorizada. Compare o quadro de contato com o início do som. A coleta por ADB não mede o atraso de mídia.
- Confirme câmera e microfone com uma prévia local. A permissão sozinha não demonstra captura. Confirme com TalkBack os nomes e a ordem de foco dos controles de cena e áudio.

## Pacotes

    python check-packages.py projeto.zip teste.apk pacote.aab

Compare o ZIP interno do projeto, o APK e o AAB da mesma compilação. O verificador compara configuração, arquivos web e imprime SHA-256. No SDK, use apksigner verify --print-certs em cada APK antes de tentar atualizar. Confira o certificado de distribuição esperado e a progressão do versionCode. A assinatura de upload pode diferir da assinatura de distribuição do Google Play. Preserve a instalação atual se houver divergência. Nunca coloque chaves privadas neste diretório.
