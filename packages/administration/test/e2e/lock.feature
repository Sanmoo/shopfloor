# language: pt
Funcionalidade: Trava da Instalação

  # Só um por vez pode mexer numa Instalação: o Controlador ou a CLI. Quem chega depois é recusado
  # e fica sabendo quem chegou antes. Um programa que o Controlador deixou aberto não impede o
  # próximo.

  Cenário: A trava é de um por vez, e um programa que o Controlador iniciou não a segura
    Dado que o Controlador tem a trava
    E que ele iniciou um programa, que continua aberto
    Quando a CLI pede a trava
    Então ela é recusada e fica sabendo que o Controlador tem a trava, e em qual processo
    Quando o Controlador solta a trava
    E a CLI pede a trava
    Então ela recebe a trava, com aquele programa ainda aberto
    E o arquivo da trava diz que ela é da CLI, e em qual processo
    E só o dono da Instalação tem acesso à pasta e ao arquivo da trava
